"""progress_state consumption: lazy-input/staged-block waits are excluded from node timing,
and subgraph-internal nodes are attributed to their host instead of degrading the whole run
to a lower bound. Mirrors the production event shapes (WebUIProgressHandler._send_progress_state
excludes pending nodes; ephemeral nodes carry parent_node_id/real_node_id)."""
import sys, tempfile, types
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from workflow_eta_history import WorkflowETAHistory
from workflow_eta_tracker import WorkflowETATracker


def mktracker(history, graph, outputs, clock):
    return WorkflowETATracker(types.SimpleNamespace(send_sync=lambda *a: None), history,
                              find_prompt_fn=lambda pid: (graph, outputs), clock=lambda: clock[0],
                              verbose=False, start_thread=False, device="gpu",
                              resident_fn=lambda: frozenset())


def state_payload(pid, entries):
    """Mimic WebUIProgressHandler._send_progress_state: only non-pending nodes appear."""
    nodes = {}
    for nid, (value, maximum, st, parent) in entries.items():
        nodes[nid] = {"value": value, "max": maximum, "state": st, "node_id": nid, "prompt_id": pid,
                      "display_node_id": nid, "parent_node_id": parent,
                      "real_node_id": parent or nid}
    return {"prompt_id": pid, "nodes": nodes}


with tempfile.TemporaryDirectory() as d:
    h = WorkflowETAHistory(d + "/h.sqlite")
    clock = [0.0]

    # ---- W2: a node that goes pending while waiting for lazy inputs does not charge the
    # wait to its own duration, and the sampler startup (t_first) excludes it too.
    graph = {"m": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "a.safetensors"}},
             "s": {"class_type": "KSampler", "inputs": {"steps": 4, "model": ["m", 0]}}}
    t = mktracker(h, graph, ["s"], clock)
    t._on_start({"prompt_id": "p"})
    t._on_executing({"prompt_id": "p", "node": "s"})
    t._on_progress_state(state_payload("p", {"m": (1, 1, "finished", None), "s": (0, 1, "running", None)}))
    assert t.run.cur.get("pending_since") is None  # present in the snapshot: working
    clock[0] = 5.0
    t._on_progress_state(state_payload("p", {"m": (1, 1, "finished", None)}))  # s dropped out: pending
    assert t.run.cur.get("pending_since") == 5.0
    clock[0] = 20.0
    t._on_progress_state(state_payload("p", {"m": (1, 1, "finished", None), "s": (0, 1, "running", None)}))
    assert t.run.cur["pending_total"] == 15.0 and t.run.cur.get("pending_since") is None
    for step in range(1, 5):  # four 1s steps after the resume
        clock[0] = 20.0 + step
        t._on_progress({"prompt_id": "p", "node": "s", "value": step, "max": 4})
    # The sampler-level live estimate rides along in the status payload.
    ne = t.status_snapshot().get("current_node_eta")
    assert ne and ne["node"] == "s" and ne["class"] == "KSampler" and ne["max"] == 4 and ne["value"] == 4, ne
    assert ne.get("step") is not None and ne.get("remaining") == 0.0 and ne.get("pending") is None, ne
    clock[0] = 25.0
    t._on_executing({"prompt_id": "p", "node": None})
    rec = t.run.done[-1]
    # wall time was 25s, but 15s of it was waiting: work time is 10s, and the sampler
    # startup (first tick at 21) counts 6s, not 21s.
    assert abs(rec["duration"] - 10.0) < 1e-9, rec
    assert rec["sampler"][0] == 4 and abs(rec["sampler"][1] - 6.0) < 1e-9 and abs(rec["sampler"][2] - 1.0) < 1e-9, rec

    # ---- W2: an open pending segment is subtracted from the historical prediction countdown.
    clock[0] = 0.0
    t2 = mktracker(h, graph, ["s"], clock)
    t2._on_start({"prompt_id": "p2"})
    t2._on_executing({"prompt_id": "p2", "node": "s"})
    t2.run.preds["s"] = {"seconds": 100.0, "low": 90.0, "high": 110.0, "tier": "node-few", "n": 3}
    clock[0] = 10.0
    t2._on_progress_state(state_payload("p2", {}))  # s drops out and stays out
    assert t2.run.cur["pending_since"] == 10.0
    rem = t2._current_remaining(t2.run, t2.run.cur, t2.run.preds["s"], 40.0)
    # work = 40s wall - 30s pending = 10s -> 100 - 10 = 90
    assert abs(rem - 90.0) < 1e-9, rem
    t2.run = None

    # ---- W3: subgraph internals resolve to their host; no false approximate, host-level
    # attribution, and the whole-host prediction drives the ETA while internals run.
    graph2 = {"host": {"class_type": "SubgraphHost", "inputs": {}},
              "out": {"class_type": "VAEDecode", "inputs": {"samples": ["host", 0]}}}
    clock[0] = 0.0
    t3 = mktracker(h, graph2, ["out"], clock)
    t3._on_start({"prompt_id": "p3"})
    t3.run.preds["host"] = {"seconds": 300.0, "low": 280.0, "high": 320.0, "tier": "node-class", "n": 2}
    t3.run.preds["out"] = {"seconds": 20.0, "low": 18.0, "high": 22.0, "tier": "node-class", "n": 2}
    done = t3.run.done
    clock[0] = 10.0
    t3._on_executing({"prompt_id": "p3", "node": "host"})
    # Expansion: the server reports the internal sampler as running, parented to the host.
    t3._on_progress_state(state_payload("p3", {"host": (0, 1, "running", None),
                                               "i1": (0, 1, "running", "host")}))
    clock[0] = 20.0
    t3._on_executing({"prompt_id": "p3", "node": "i1"})
    assert not t3.run.approximate, "subgraph internals must not degrade the run"
    assert t3.run.cur["host"] == "host" and "i1" not in t3.run.todo
    for step in range(1, 21):  # 20 half-second steps of the internal sampler
        clock[0] = 50.0 + step * 0.5
        t3._on_progress({"prompt_id": "p3", "node": "i1", "value": step, "max": 20})
    clock[0] = 60.0
    eta = t3._workflow_eta(t3.run, 60.0)
    # host spent = host expansion segment (10s) + internal segment so far (40s) = 50s
    # remaining = (300 - 50) + 20 (out) = 270
    assert not eta["lower_bound"], eta
    assert abs(eta["remaining"] - 270.0) < 1e-6, eta
    clock[0] = 70.0
    t3._on_executing({"prompt_id": "p3", "node": "host"})  # host resumes: internals finished
    host_rec = next(r for r in done if r["node"] == "host")
    assert all(r["node"] != "i1" for r in done), "internals are attributed, not recorded separately"
    # host = expansion (10) + internal segment (50)
    assert abs(host_rec["duration"] - 60.0) < 1e-6, host_rec
    clock[0] = 75.0
    t3._on_success({"prompt_id": "p3"})
    assert abs(host_rec["duration"] - 65.0) < 1e-6, host_rec  # + final 5s segment
    row = h._db.execute("SELECT class_type, duration FROM node_runs ORDER BY id DESC LIMIT 1").fetchone()
    assert row[0] == "SubgraphHost" and abs(row[1] - 65.0) < 1e-6, row

    # ---- W3 without a learned host prediction: the internal sampler's live estimate still
    # counts, but the run stays a lower bound (the rest of the host's work is unpriced).
    clock[0] = 0.0
    h4 = WorkflowETAHistory(d + "/h4.sqlite")  # fresh history: no learned host prediction
    t4 = mktracker(h4, graph2, ["out"], clock)
    t4._on_start({"prompt_id": "p4"})
    assert t4.run.preds.get("host", {}).get("seconds") is None, t4.run.preds.get("host")
    t4.run.preds["out"] = {"seconds": 20.0, "low": 18.0, "high": 22.0, "tier": "node-class", "n": 2}
    clock[0] = 10.0
    t4._on_executing({"prompt_id": "p4", "node": "host"})
    t4._on_progress_state(state_payload("p4", {"host": (0, 1, "running", None),
                                               "i1": (0, 1, "running", "host")}))
    clock[0] = 20.0
    t4._on_executing({"prompt_id": "p4", "node": "i1"})
    assert not t4.run.approximate
    for step in range(1, 11):  # half of the internal sampler's 20 steps
        clock[0] = 50.0 + step * 0.5
        t4._on_progress({"prompt_id": "p4", "node": "i1", "value": step, "max": 20})
    clock[0] = 56.0
    eta = t4._workflow_eta(t4.run, 56.0)
    # live: 10 steps left * 0.5s - 1s since the last tick (55.0) = 4.0, plus out's 20s
    assert eta["lower_bound"], eta
    assert abs(eta["remaining"] - 24.0) < 1e-6, eta
    t4.run = None
    h4.close()

    # ---- EMA smoothing: the live sampler estimate mirrors tqdm's ratio-of-EMAs in
    # seconds-per-unit; the recorded step stays a robust median.
    clock[0] = 0.0
    h5 = WorkflowETAHistory(d + "/h5.sqlite")
    t5 = mktracker(h5, graph, ["s"], clock)
    t5._on_start({"prompt_id": "p5"})
    t5._on_executing({"prompt_id": "p5", "node": "s"})
    t5._on_progress({"prompt_id": "p5", "node": "s", "value": 1, "max": 6})  # tick at t=0
    clock[0] = 4.0
    t5._on_progress({"prompt_id": "p5", "node": "s", "value": 2, "max": 6})  # one 4 s/unit interval
    # Single interval: the EMA equals the raw rate (tqdm's bias correction cancels).
    assert abs(t5._current_remaining(t5.run, t5.run.cur, None, 4.0) - 4 * 4.0) < 1e-9
    clock[0] = 5.0
    t5._on_progress({"prompt_id": "p5", "node": "s", "value": 3, "max": 6})  # one 1 s/unit interval
    # Two intervals: the weighted blend, not the newest raw rate.
    alpha = 0.3
    ema_dn = alpha * 1 + (1 - alpha) * (alpha * 1)
    ema_dt = alpha * 1 + (1 - alpha) * (alpha * 4)
    assert abs(t5._current_remaining(t5.run, t5.run.cur, None, 5.0) - 3 * (ema_dt / ema_dn)) < 1e-9
    clock[0] = 6.0
    t5._on_executing({"prompt_id": "p5", "node": None})
    rec = t5.run.done[-1]
    assert rec["sampler"][0] == 6 and abs(rec["sampler"][2] - 2.5) < 1e-9, rec  # median([4, 1]), not the EMA
    t5.run = None
    h5.close()
    h.close()

print("PASS: progress_state pending waits excluded from timing, subgraph internals attributed to host")