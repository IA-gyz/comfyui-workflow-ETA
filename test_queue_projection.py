"""Queue-depth projection: pending prompts behind the running one are priced with the same
whole-graph signature + runs history the run-level prior uses. The projection is cached per
queue change and invalidated when history is recorded; the payload's `projected` is measured
from now (running prompt's remaining + queued work)."""
import sys, tempfile, types
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from workflow_eta_history import WorkflowETAHistory, make_workflow_eta_graph_signature
from workflow_eta_tracker import (WorkflowETATracker, _workflow_eta_model_map,
                                  _workflow_eta_workload_lineage)

graph_a = {"m": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "a.safetensors"}},
           "s": {"class_type": "KSampler", "inputs": {"steps": 4, "model": ["m", 0]}}}
graph_q = dict(graph_a, x={"class_type": "VAEDecode", "inputs": {"samples": ["s", 0], "vae": ["m", 2]}})
sig_q = make_workflow_eta_graph_signature(graph_q, _workflow_eta_model_map(graph_q),
                                          _workflow_eta_workload_lineage(graph_q))


def mk(history, clock, pending, with_queue=True):
    queue = types.SimpleNamespace(get_current_queue_volatile=lambda: ([], list(pending))) if with_queue else None
    server = types.SimpleNamespace(send_sync=lambda *a: None, prompt_queue=queue)
    return WorkflowETATracker(server, history, find_prompt_fn=lambda pid: (graph_a, ["s"]),
                              clock=lambda: clock[0], verbose=False, start_thread=False,
                              device="gpu", resident_fn=lambda: frozenset())


with tempfile.TemporaryDirectory() as d:
    h = WorkflowETAHistory(d + "/h.sqlite")
    clock = [0.0]
    pending = [(1, "q1", graph_q, None, ["x"], None)]
    t = mk(h, clock, pending)
    t._on_start({"prompt_id": "run"})
    t._on_executing({"prompt_id": "run", "node": "s"})
    snap = t.status_snapshot()
    # No history for the queued workflow yet: counted but unpriced.
    assert snap["queue"] == {"pending": 1, "projected": None, "unpriced": 1}, snap["queue"]

    # Learn the queued workflow; the projection prices it. The running prompt has no
    # predictions yet, so its remaining is 0 and projected == the learned 200s.
    for i in range(3):
        h.record_run(f"old{i}", 200.0, 3, 0, cold=True, graph_sig=sig_q, device="gpu")
    t._queue_cache = None
    t._push(t.run, force=True)
    snap = t.status_snapshot()
    assert snap["queue"]["pending"] == 1 and snap["queue"]["unpriced"] == 0, snap["queue"]
    assert abs(snap["queue"]["projected"] - 200.0) < 1e-6, snap["queue"]

    # The cache holds the projection across pushes while the pending set is unchanged,
    # even after new history lands; recording (via _flush) invalidates it.
    for i in range(3):
        h.record_run(f"new{i}", 500.0, 3, 0, cold=True, graph_sig=sig_q, device="gpu")
    t._push(t.run, force=True)
    assert abs(t.status_snapshot()["queue"]["projected"] - 200.0) < 1e-6, "cache holds the old projection"
    fake = types.SimpleNamespace(done=[], node_cold={}, initial=None, prompt_id="touch", cached=set(), graph_sig=None)
    t._flush(fake, 1.0)
    t._push(t.run, force=True)
    assert t.status_snapshot()["queue"]["projected"] > 200.0, "re-priced after invalidation"

    # Empty queue -> no projection; a server without prompt_queue -> the field stays None.
    t2 = mk(h, clock, [])
    t2._on_start({"prompt_id": "r2"})
    t2._on_executing({"prompt_id": "r2", "node": "s"})
    assert t2.status_snapshot()["queue"] is None
    t3 = mk(h, clock, pending, with_queue=False)
    t3._on_start({"prompt_id": "r3"})
    t3._on_executing({"prompt_id": "r3", "node": "s"})
    assert t3.status_snapshot()["queue"] is None

    # Cap: pending prompts beyond the prediction cap count as unpriced, not projected.
    many = [(i, f"m{i}", graph_q, None, ["x"], None) for i in range(30)]
    t4 = mk(h, clock, many)
    t4._on_start({"prompt_id": "r4"})
    t4._on_executing({"prompt_id": "r4", "node": "s"})
    q = t4.status_snapshot()["queue"]
    assert q["pending"] == 30 and q["unpriced"] == 5 and q["projected"] is None, q

    # A model-free graph records warm (_flush: no cold nodes) and must be queried warm
    # too, or its queue projection could never match its own history.
    graph_nm = {"e": {"class_type": "EmptyImage", "inputs": {"width": 64, "height": 64}},
                "p": {"class_type": "PreviewImage", "inputs": {"images": ["e", 0]}}}
    assert not any(_workflow_eta_model_map(graph_nm).values()), "the model-free graph must carry no models"
    sig_nm = make_workflow_eta_graph_signature(graph_nm, _workflow_eta_model_map(graph_nm),
                                               _workflow_eta_workload_lineage(graph_nm))
    h.record_run("nm0", 3.2, 2, 0, cold=False, graph_sig=sig_nm, device="gpu")
    t5 = mk(h, clock, [(1, "nmq", graph_nm, None, ["p"], None)])
    t5._on_start({"prompt_id": "r5"})
    t5._on_executing({"prompt_id": "r5", "node": "s"})
    q = t5.status_snapshot()["queue"]
    assert q["pending"] == 1 and q["unpriced"] == 0 and abs(q["projected"] - 3.2) < 1e-6, q

    for tracker in (t, t2, t3, t4, t5):
        tracker.run = None
    h.close()

print("PASS: queue-depth projection prices pending prompts, caches per queue change, invalidates on recording")