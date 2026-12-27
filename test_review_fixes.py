"""Regression checks for review fixes. Run: python test_review_fixes.py"""
import os, tempfile, json, subprocess
from types import SimpleNamespace
from unittest.mock import patch
import workflow_eta_tracker as t
from workflow_eta_history import WorkflowETAHistory, make_workflow_eta_graph_signature as graph_sig
from workflow_eta_diagnostics import safe, is_secret_key

# secrets
for key in ("token", "api_token", "hf_token", "civitai_token", "openai_api_key", "apiKey", "accessToken", "client-secret"):
    assert is_secret_key(key) and safe({key: "x"})[key] == "[REDACTED]", key
for key in ("max_tokens", "tokenizer", "token_normalization", "sampler_name", "steps"):
    assert not is_secret_key(key), key
run = SimpleNamespace(graph={"1": {"class_type": "Api", "inputs": {"api_key": "LEAK1", "hf_token": "LEAK2"}}}, reach={"1"},
    model_map={}, node_cold={}, shape_plans={}, step_plans={"1": {"steps": 1}}, video_sources={})
assert "LEAK" not in json.dumps(t._workflow_eta_watch_rows(run, {}, "cpu"))

# sampler/guider names change the whole-run signature; titles still do not
def g(**k): return {"1": {"class_type": "KSampler", "inputs": k}}
for key in ("sampler_name", "guider_name", "scheduler_name"):
    assert graph_sig(g(**{key: "a"})) != graph_sig(g(**{key: "b"})), key
assert graph_sig(g(title="a")) == graph_sig(g(title="b"))

# partly cached runs do not feed the whole-run prior
h = WorkflowETAHistory(os.path.join(tempfile.mkdtemp(), "h.db"))
for i, (duration, cached) in enumerate([(100, 0), (100, 0), (5, 9), (5, 9), (5, 9)]):
    h.record_run(str(i), duration, 10, cached, False, graph_sig="g")
assert h.predict_run("g", False, full_only=True)["seconds"] == 100
assert h.predict_run("g", False)["seconds"] == 5  # queue pricing keeps cached re-runs
h.close()

# a queued re-run is still priced when the only comparable history is partly cached
h = WorkflowETAHistory(os.path.join(tempfile.mkdtemp(), "h.db"))
queued = [1, "q", g(steps=20)]
server = SimpleNamespace(prompt_queue=SimpleNamespace(get_current_queue_volatile=lambda: ([], [queued])), send_sync=lambda *a: None)
tracker = t.WorkflowETATracker(server, h, start_thread=False, verbose=False)
tracker.resident_fn = lambda: True
sig = graph_sig(queued[2], t._workflow_eta_model_map(queued[2]), t._workflow_eta_workload_lineage(queued[2]))
h.record_run("warm", 20, 2, 1, False, device=tracker.device, graph_sig=sig)
assert tracker._queue_info()["projected"] == 20
assert h.predict_run(sig, False, tracker.device, full_only=True) is None
h.close()

# local request detection
def request(remote, local="192.168.1.5", headers=None):
    return SimpleNamespace(remote=remote, headers=headers or {},
        transport=SimpleNamespace(get_extra_info=lambda name: (local, 8188)))
assert t._workflow_eta_is_local_request(request("127.0.0.1"))
assert t._workflow_eta_is_local_request(request("192.168.1.5"))
assert not t._workflow_eta_is_local_request(request("192.168.1.9"))
assert not t._workflow_eta_is_local_request(request("127.0.0.1", headers={"X-Forwarded-For": "1.2.3.4"}))

# a failed ffprobe call is retried, not cached
t._workflow_eta_video_header.cache_clear()
good = SimpleNamespace(stdout=json.dumps({"streams": [{"width": 8, "height": 8, "nb_frames": "3"}]}))
with patch.object(subprocess, "run", side_effect=[subprocess.TimeoutExpired("ffprobe", .5), good]):
    try:
        t._workflow_eta_video_header("ffprobe", "/fake", 1, 1)
    except subprocess.TimeoutExpired:
        pass
    assert t._workflow_eta_video_header("ffprobe", "/fake", 1, 1)["frames"] == 3
print("PASS: review fixes")
