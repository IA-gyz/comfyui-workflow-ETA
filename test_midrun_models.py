"""Mid-run model churn: the observer-assisted residency re-check at node boundaries
(promotion for models loaded this run, demotion under offload pressure) and the live
load-time correction that adds observer-measured load_models_gpu seconds back to a
warm-predicted node's remaining time."""
import sys, tempfile, types
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from workflow_eta_history import WorkflowETAHistory
from workflow_eta_tracker import (WorkflowETATracker, _workflow_eta_model_map,
                                  _workflow_eta_workload_lineage, make_workflow_eta_signature,
                                  _workflow_eta_offloaded_bytes)

# Two independent model chains: loader "1"/"4", sampler "2"/"5". Both samplers are outputs.
graph = {
    "1": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "a.safetensors"}},
    "2": {"class_type": "KSampler", "inputs": {"model": ["1", 0], "steps": 20}},
    "4": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "b.safetensors"}},
    "5": {"class_type": "KSampler", "inputs": {"model": ["4", 0], "steps": 20}},
}
_MODELS = _workflow_eta_model_map(graph)
_WL = _workflow_eta_workload_lineage(graph)

def sig_of(nid):
    return make_workflow_eta_signature(graph[nid]["class_type"], graph[nid]["inputs"],
                                       _MODELS[nid], workload=_WL.get(nid, ([], False))[0])

def machine(offloaded):
    return {"models": [{"class": "Model", "device": "cuda:0", "total_bytes": 5e9,
                        "resident_bytes": max(0.0, 5e9 - offloaded), "offloaded_bytes": offloaded}]}

def mk(history, resident, clock, last_models=(), machine_on=True):
    server = types.SimpleNamespace(send_sync=lambda *a: None)
    t = WorkflowETATracker(server, history, find_prompt_fn=lambda pid: (graph, ["2", "5"]),
                           clock=lambda: clock[0], verbose=False, start_thread=False,
                           device="dev", resident_fn=lambda: resident)
    if machine_on:
        t.machine_fn = lambda: machine(0.0)
    t.last_models = frozenset(last_models)
    return t

def learn(h):
    """One warm (10s) and one cold (40s) sample per sampler, matched like _prepare predicts."""
    for nid in ("2", "5"):
        sig, mkey = sig_of(nid)
        h.record_node("KSampler", sig, 10.0, cold=False, device="dev", model_key=mkey, node_id=nid)
        h.record_node("KSampler", sig, 40.0, cold=True, device="dev", model_key=mkey, node_id=nid)

# ---- the offloaded-bytes helper ----
assert _workflow_eta_offloaded_bytes(None) is None
assert _workflow_eta_offloaded_bytes({}) is None
assert _workflow_eta_offloaded_bytes({"models": []}) is None
assert _workflow_eta_offloaded_bytes({"models": [{"offloaded_bytes": 2e9}]}) == 2e9
assert _workflow_eta_offloaded_bytes({"models": [{"offloaded_bytes": 1e9}, {"offloaded_bytes": 2e9}]}) == 3e9
assert _workflow_eta_offloaded_bytes({"models": [{"offloaded_bytes": True}]}) is None  # bools are not bytes

with tempfile.TemporaryDirectory() as d:
    # ---- demotion: a mid-run load under offload pressure reclassifies never-loaded pending nodes ----
    h = WorkflowETAHistory(d + "/h1.sqlite")
    clock = [0.0]
    learn(h)
    t = mk(h, frozenset({("Model", 5e9)}), clock, last_models=("a.safetensors",))
    t._on_start({"prompt_id": "run"})
    run = t.run
    assert run.node_cold["2"] is False and run.node_cold["5"] is True  # "b" was not in the previous run
    assert abs(run.preds["2"]["seconds"] - 10.0) < 1e-6
    assert abs(run.preds["5"]["seconds"] - 40.0) < 1e-6
    t._on_executing({"prompt_id": "run", "node": "4"})  # the b loader runs
    t.observe_model_management("run", "4", 2.0, machine(2e9))  # ...and loads under pressure
    assert run.resident_now == {"b.safetensors"}
    t._on_executing({"prompt_id": "run", "node": "2"})  # node boundary -> re-check
    assert run.node_cold["2"] is True and run.node_cold["1"] is True, "never-loaded warm nodes demote"
    assert abs(run.preds["2"]["seconds"] - 40.0) < 1e-6, "demoted node re-predicts from cold history"
    assert run.node_cold["5"] is False and abs(run.preds["5"]["seconds"] - 10.0) < 1e-6, \
        "node 4's load promotes the b sampler to warm in the same re-check"
    t.run = None
    h.close()

with tempfile.TemporaryDirectory() as d:
    # ---- no pressure evidence -> no demotion ----
    h = WorkflowETAHistory(d + "/h2.sqlite")
    clock = [0.0]
    learn(h)
    t = mk(h, frozenset({("Model", 5e9)}), clock, last_models=("a.safetensors",))
    t._on_start({"prompt_id": "run"})
    t._on_executing({"prompt_id": "run", "node": "4"})
    t.observe_model_management("run", "4", 2.0, machine(0.0))  # a load, but nothing displaced
    t._on_executing({"prompt_id": "run", "node": "2"})
    assert t.run.node_cold["2"] is False, "a load without offload growth must not demote"
    assert abs(t.run.preds["2"]["seconds"] - 10.0) < 1e-6
    t.run = None
    h.close()

with tempfile.TemporaryDirectory() as d:
    # ---- promotion: models loaded this run make a prepare-cold pending node warm ----
    h = WorkflowETAHistory(d + "/h3.sqlite")
    clock = [0.0]
    learn(h)
    t = mk(h, frozenset(), clock)  # nothing resident at start -> every model node prepares cold
    t._on_start({"prompt_id": "run"})
    run = t.run
    assert run.node_cold["2"] is True and run.node_cold["5"] is True
    assert abs(run.preds["2"]["seconds"] - 40.0) < 1e-6
    t._on_executing({"prompt_id": "run", "node": "1"})  # the a loader runs
    t.observe_model_management("run", "1", 1.0, machine(0.0))
    assert run.resident_now == {"a.safetensors"}
    t._on_executing({"prompt_id": "run", "node": "2"})  # boundary: node 2's models are now resident
    assert run.node_cold["2"] is False, "models loaded this run promote the pending node to warm"
    assert abs(run.preds["2"]["seconds"] - 10.0) < 1e-6
    assert run.node_cold["5"] is True, "unrelated node stays cold"
    t.run = None
    h.close()

with tempfile.TemporaryDirectory() as d:
    # ---- no machine telemetry -> demotion stays off; promotion still works ----
    h = WorkflowETAHistory(d + "/h4.sqlite")
    clock = [0.0]
    learn(h)
    t = mk(h, frozenset({("Model", 5e9)}), clock, last_models=("a.safetensors",), machine_on=False)
    t._on_start({"prompt_id": "run"})
    t._on_executing({"prompt_id": "run", "node": "4"})
    t.observe_model_management("run", "4", 2.0, machine(2e9))
    t._on_executing({"prompt_id": "run", "node": "2"})
    assert t.run.node_cold["2"] is False, "without a run-start baseline nothing can be 'displaced'"
    t.run = None
    h.close()

with tempfile.TemporaryDirectory() as d:
    # ---- live load correction in _current_remaining ----
    h = WorkflowETAHistory(d + "/h5.sqlite")
    clock = [0.0]
    learn(h)
    t = mk(h, frozenset({("Model", 5e9)}), clock, last_models=("a.safetensors",))
    t._on_start({"prompt_id": "run"})
    t._on_executing({"prompt_id": "run", "node": "2"})  # warm-predicted node 2 starts at t=0
    run = t.run
    clock[0] = 3.0  # 3s spent; the observer measured a 4s model load on this node
    run.model_management["2"] = 4.0
    assert abs(t._current_remaining(run, run.cur, run.preds["2"], 3.0) - 11.0) < 1e-6, \
        "warm prediction + unaccounted load time"
    run.model_management.clear()
    assert abs(t._current_remaining(run, run.cur, run.preds["2"], 3.0) - 7.0) < 1e-6, "unchanged without loads"
    run.model_management["2"] = 4.0
    run.node_cold["2"] = True
    assert abs(t._current_remaining(run, run.cur, run.preds["2"], 3.0) - 7.0) < 1e-6, \
        "cold predictions already include loading"
    run.node_cold["2"] = False
    run.model_map["2"] = ()
    assert abs(t._current_remaining(run, run.cur, run.preds["2"], 3.0) - 7.0) < 1e-6, \
        "a model-free node's every-run load is already inside its recorded history"
    run.model_map["2"] = _MODELS["2"]
    # The EMA/sampler branch estimates compute from measured steps and never adds load time.
    run.node_cold["2"] = False
    run.cur["max"] = 4
    run.cur["ticks"].append((0.0, 1))
    run.cur["ticks"].append((2.0, 2))
    assert abs(t._current_remaining(run, run.cur, run.preds["2"], 3.0) - 3.0) < 1e-6
    run.model_management["2"] = 50.0
    assert abs(t._current_remaining(run, run.cur, run.preds["2"], 3.0) - 3.0) < 1e-6, \
        "measured step rate dominates; load time is already spent"
    t.run = None
    h.close()

print("PASS: mid-run model churn — residency re-check at boundaries (promotion, pressure demotion) and live load-time correction")