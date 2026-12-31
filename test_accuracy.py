"""v0.2.38: lazy-switch pruning, upstream patch chains and per-step profiles."""
import os
import sqlite3
import tempfile
from collections import deque

import workflow_eta_history as H
import workflow_eta_tracker as T

# Lazy switches follow only the selected side.
graph = {
    "t": {"class_type": "Magik.Toggle", "inputs": {"value": False}},
    "a": {"class_type": "KSampler", "inputs": {}},
    "b": {"class_type": "KSampler", "inputs": {}},
    "s": {"class_type": "MagikComboSwitch", "inputs": {"switch": ["t", 0], "on_true_1": ["a", 0], "on_false_1": ["b", 0]}},
    "o": {"class_type": "SaveImage", "inputs": {"images": ["s", 0]}},
}
assert T._workflow_eta_active(graph, ["o"]) == {"o", "s", "t", "b"}
graph["t"]["class_type"] = "SomethingComputed"
assert {"a", "b"} <= T._workflow_eta_active(graph, ["o"])
assert not {"a", "b"} & T._workflow_eta_active(graph, ["o"], drop_unresolved=True)

# A model patch changes the chain; routing through Any Switch does not.
base = {
    "m": {"class_type": "UNETLoader", "inputs": {"unet_name": "x.safetensors"}},
    "acc": {"class_type": "Accelerator", "inputs": {"model": ["m", 0], "preset": "Max"}},
    "k": {"class_type": "SamplerCustom", "inputs": {"model": ["m", 0], "positive": ["p", 0]}},
}
plain = T._workflow_eta_patch_chain(base, "k")
base["any"] = {"class_type": "Any Switch (rgthree)", "inputs": {"any_01": ["m", 0]}}
base["k"]["inputs"]["model"] = ["any", 0]
assert T._workflow_eta_patch_chain(base, "k") == plain
base["any"]["inputs"]["any_01"] = ["acc", 0]
assert T._workflow_eta_patch_chain(base, "k") != plain


# Profiles reproduce skipped steps, rescale to current speed and include the tail.
def cursor(times, profiles, maximum=6):
    return {"ticks": deque((t, i + 1) for i, t in enumerate(times)), "max": maximum,
            "profiles": profiles, "repeated": False}


profile = {"t": [0, 10, 10, 20, 20, 30], "tail": 2.0}
assert abs(T._workflow_eta_profile_remaining(cursor([5], [profile]), 5) - 32) < 1e-9
assert abs(T._workflow_eta_profile_remaining(cursor([5, 15, 15], [profile]), 15) - 22) < 1e-9
assert T._workflow_eta_profile_remaining(cursor([5, 15, 25], [profile]), 25) is None  # pattern mismatch
assert T._workflow_eta_profile_remaining(cursor([5], []), 5) is None

# Old databases migrate; chain rows win and legacy rows remain the fallback.
with tempfile.TemporaryDirectory() as root:
    path = os.path.join(root, "h.sqlite")
    old = sqlite3.connect(path)
    old.execute("CREATE TABLE node_runs (id INTEGER PRIMARY KEY, ts REAL, class_type TEXT, sig TEXT,"
                "model_key TEXT, device TEXT, cold INTEGER, pressure INTEGER, duration REAL, work REAL)")
    old.execute("INSERT INTO node_runs (class_type,sig,device,cold,duration) VALUES ('K','s','',0,100)")
    old.commit()
    old.close()
    history = H.WorkflowETAHistory(path)
    assert history.predict_node("K", "s", False, node_id="1", chain="new")["seconds"] == 100
    record = {"meta": ("K", "s", ""), "node": "1", "duration": 50.0, "cold": False, "chain": "new",
              "sampler": (6, 1.0, 5.0), "step_sig": None, "tail": 0.0, "profile": profile}
    history.record_completed_run([record], "p", 60.0, 1, 0, False, graph_sig="g", ran={"1"})
    found = history.predict_node("K", "s", False, node_id="1", chain="new")
    assert found["seconds"] == 50 and found["chain_match"]
    assert history.step_profiles("K", "s", "new", 6, False, "", "1") == [profile]
    assert history.step_profiles("K", "s", "other", 6, False, "", "1") == []
    assert history.recent_run_nodes("g") == [{"1"}]
    history.close()
# WAL impossible (network share) -> the default journal still serves the pack.
import unittest.mock
with tempfile.TemporaryDirectory() as root:
    path = os.path.join(root, "h.sqlite")
    with unittest.mock.patch.object(H.WorkflowETAHistory, "_journal",
                                    side_effect=sqlite3.OperationalError("disk I/O error")):
        history = H.WorkflowETAHistory(path)
    assert history._db.execute("PRAGMA journal_mode").fetchone()[0] == "delete"
    history.record_completed_run([{"meta": ("K", "s", ""), "node": "1", "duration": 5.0, "cold": False,
                                   "sampler": None, "step_sig": None}], "p", 5.0, 1, 0, False)
    assert history.predict_node("K", "s", False, node_id="1")["seconds"] == 5.0
    history.close()

# A corrupt database is set aside and replaced.
with tempfile.TemporaryDirectory() as root:
    path = os.path.join(root, "h.sqlite")
    with open(path, "wb") as handle:
        handle.write(b"junk" * 100)
    history = H.WorkflowETAHistory(path)
    assert history.predict_node("K", "s", False)["seconds"] is None
    assert any(".corrupt-" in name for name in os.listdir(root))
    history.close()

# A badly scaled profile follows the observed speed from the first interval.
slow = {"t": list(range(10)), "tail": 0.0}
assert abs(T._workflow_eta_profile_remaining(cursor([0, 10], [slow], 10), 10) - 80) < 1e-9


# Step time is the mean of the pass, and cached nodes on pruned branches are remembered.
def run_tracker():
    import types
    clock = [0.0]
    graph = {"c": {"class_type": "Loader", "inputs": {}},
             "k": {"class_type": "KSampler", "inputs": {"steps": 5, "model": ["c", 0]}},
             "x": {"class_type": "Loader", "inputs": {"v": 2}},
             "s": {"class_type": "MagikComboSwitch", "inputs": {"switch": ["t", 0], "on_true_1": ["x", 0], "on_false_1": ["k", 0]}},
             "t": {"class_type": "Magik.Toggle", "inputs": {"value": False}},
             "o": {"class_type": "SaveImage", "inputs": {"images": ["s", 0]}}}
    with tempfile.TemporaryDirectory() as root:
        history = H.WorkflowETAHistory(os.path.join(root, "h.sqlite"))
        tracker = T.WorkflowETATracker(types.SimpleNamespace(send_sync=lambda *a, **k: None), history,
                                       find_prompt_fn=lambda pid: (graph, ["o"]), clock=lambda: clock[0],
                                       verbose=False, start_thread=False)
        tracker.on_event("execution_start", {"prompt_id": "p"})
        tracker.on_event("execution_cached", {"prompt_id": "p", "nodes": ["x"]})
        tracker.on_event("executing", {"prompt_id": "p", "node": "k"})
        for value, at in enumerate((10.0, 10.0, 10.0, 10.0, 50.0), 1):  # three skipped steps
            clock[0] = at
            tracker.on_event("progress", {"prompt_id": "p", "node": "k", "value": value, "max": 5})
        tracker.on_event("execution_success", {"prompt_id": "p"})
        step = history._db.execute("SELECT step_time FROM sampler_runs").fetchone()[0]
        nodes = history._db.execute("SELECT nodes FROM run_nodes").fetchone()[0]
        history.close()
    return step, nodes


# A reused prompt id keeps the finished nodes of the first run, but no run-level history.
def reused_id():
    import types
    clock = [0.0]
    graph = {"a": {"class_type": "Loader", "inputs": {}},
             "b": {"class_type": "Slow", "inputs": {"x": ["a", 0]}},
             "o": {"class_type": "SaveImage", "inputs": {"images": ["b", 0]}}}
    with tempfile.TemporaryDirectory() as root:
        history = H.WorkflowETAHistory(os.path.join(root, "h.sqlite"))
        tracker = T.WorkflowETATracker(types.SimpleNamespace(send_sync=lambda *a, **k: None), history,
                                       find_prompt_fn=lambda pid: (graph, ["o"]), clock=lambda: clock[0],
                                       verbose=False, start_thread=False)
        tracker.on_event("execution_start", {"prompt_id": "p"})
        tracker.on_event("executing", {"prompt_id": "p", "node": "a"})
        clock[0] = 4.0
        tracker.on_event("executing", {"prompt_id": "p", "node": "b"})  # "a" finished, "b" never does
        clock[0] = 9.0
        tracker.on_event("execution_start", {"prompt_id": "p"})
        query = history._db.execute
        saved = query("SELECT class_type, duration FROM node_runs").fetchall()
        whole = (query("SELECT COUNT(*) FROM runs").fetchone()[0], query("SELECT COUNT(*) FROM run_nodes").fetchone()[0])
        history.close()
    return saved, whole


saved, whole = reused_id()
assert saved == [("Loader", 4.0)], saved
assert whole == (0, 0), whole

step, nodes = run_tracker()
assert abs(step - 10.0) < 1e-9, step
assert '"x"' in nodes, nodes
print("accuracy tests passed")

# Credential names are redacted, ordinary ComfyUI names are not.
from workflow_eta_diagnostics import is_secret_key, safe

for name in ("private_key", "access_key_id", "AWS_SECRET_ACCESS_KEY", "secretAccessKey", "AWSAccessKeyId",
             "signing_key", "GITHUB_PAT", "credential", "aws_credentials", "secrets", "client_secret_value",
             "api_key_2", "openaiApiKey", "hf_token", "password", "Authorization", "connection_string"):
    assert is_secret_key(name), name
for name in ("max_tokens", "max_total_tokens", "tokenizer", "axis_key", "batch_key", "frame_key", "shape_key",
             "minimax_keyframes", "output_path", "wildcards_path", "certain_percentage", "uncertainty_metric",
             "log_session", "author", "key", "seed", "pattern"):
    assert not is_secret_key(name), name
assert safe({"aws_credentials": {"access_key_id": "AKIAEXAMPLE"}}) == {"aws_credentials": "[REDACTED]"}
print("redaction tests passed")
