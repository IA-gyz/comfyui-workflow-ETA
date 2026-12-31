const fs = require("fs");
const vm = require("vm");
const assert = require("assert");
let extension, NodeType;
const handlers = {};
const app = { registerExtension(e) { extension = e; } };
const api = {
    addEventListener(n, f) { handlers[n] = f; },
    async fetchApi() { return { ok: true, json: async () => ({ state: "idle" }) }; }
};
class LGraphNode {
    constructor() { this.flags = {}; this.widgets = []; }
    setDirtyCanvas() {}
    addCustomWidget(widget) { this.widgets.push(widget); }
    // Mirrors the frontend LGraphNode.addDOMWidget: registers a widget on the node and returns it.
    addDOMWidget(name, type, element, options = {}) {
        const widget = { name, type, element, options, id: name + "-" + this.widgets.length, hidden: false,
            onRemove() { this.removed = true; } };
        this.addCustomWidget(widget);
        return widget;
    }
}
const motionPreference = {matches:false,addEventListener(){}};
const openedWindows = [];
const strokeRects = [];
const sandbox = { AbortController, window: { open: (url, name, feats) => { openedWindows.push([url, name, feats]); } }, matchMedia:()=>motionPreference, document: {hidden:false,addEventListener(){}}, app, api, LGraphNode, LiteGraph: { registerNodeType(n, C) { NodeType = C; }, vueNodesMode: false }, console, Date };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(__dirname + "/js/workflow_eta.js", "utf8").replace(/^import .*;\n/gm, ""), sandbox);
NodeType = class extends LGraphNode {};
extension.beforeRegisterNodeDef(NodeType, {name: "WorkflowETA"});
extension.setup();
const node = new NodeType();
node.onNodeCreated();
assert(node.isVirtualNode);
node.onAdded();
const labels = [];
const transforms = [];
const cardRects = [];
const gradients = [];
const ctx = { scale(x,y){ transforms.push([x,y]); }, save(){}, restore(){}, beginPath(){}, rect(){}, clip(){},
    fillRect(x,y,w,h){ cardRects.push([this.fillStyle,this.globalAlpha,x,y,w,h]); },
    moveTo(){},lineTo(){},closePath(){},fill(){},stroke(){},strokeRect(x,y,w,h){ strokeRects.push([this.strokeStyle,x,y,w,h]); },arc(){},arc(){},stroke(){},
    createLinearGradient(x0,y0,x1,y1){ const g={stops:[],addColorStop(o,c){g.stops.push([o,c]);}}; gradients.push([x0,y0,x1,y1,g.stops]); return g; },
    fillText(t){ labels.push(t); }, measureText(t){ return { width: t.length * 6 }; } };
const emit = (name, detail) => handlers[name]({detail});
emit("execution_start", {prompt_id:"one"});
node.onDrawForeground(ctx);
assert(labels.includes("Estimating…"));
labels.length = 0;
emit("workflow.eta", {state:"running", remaining:65, finish_ts:Date.now()/1000+65,
    elapsed:3, confidence:"estimated", fraction:.05, nodes_done:2, nodes_total:8,
    nodes_cached:4, node:"6", node_class:"KSampler", cold:true});
node.onDrawForeground(ctx);
assert(labels.includes("≈ 1m 5s"));
assert(labels.includes("2 / 8 nodes · 4 cached"));
assert(labels.includes("Current: KSampler (#6)"));
// The sampler-level live estimate extends the Current line when present; without it, behaviour is unchanged.
emit("workflow.eta", {state:"running", remaining:65, finish_ts:Date.now()/1000+65, elapsed:3,
    confidence:"estimated", fraction:.05, nodes_done:2, nodes_total:8, nodes_cached:4,
    node:"6", node_class:"KSampler", cold:true,
    current_node_eta:{node:"6", class:"KSampler", value:12, max:20, step:0.5, remaining:4.2, pending:null}});
labels.length=0;
node.onDrawForeground(ctx);
assert(labels.includes("Current: KSampler (#6) · 12/20 · ≈ 5 s"), "sampler live estimate on the Current line: "+labels.filter(l=>String(l).includes("Current:")));
assert.strictEqual(vm.runInContext("workflowNodeEtaText({state:'running',current_node_eta:{node:'9',host:'2',max:10,value:3,remaining:2}})",sandbox),
    "subgraph #2 (#9) · 3/10 · ≈ 2 s", "subgraph internals are named by their host");
// Queue projection extends the nodes line while prompts wait behind the running one, and clears otherwise.
emit("workflow.eta", {state:"running", remaining:65, finish_ts:Date.now()/1000+65, elapsed:3,
    confidence:"estimated", fraction:.05, nodes_done:2, nodes_total:8, nodes_cached:4,
    node:"6", node_class:"KSampler", cold:true, queue:{pending:3, projected:4500, unpriced:0}});
labels.length=0;
node.onDrawForeground(ctx);
assert(labels.includes("2 / 8 nodes · 4 cached · 3 queued · all ≈ 1h 15m"), "queue projection on the canvas: "+labels.filter(l=>String(l).includes("nodes ·")));
emit("workflow.eta", {state:"running", remaining:65, finish_ts:Date.now()/1000+65, elapsed:3,
    confidence:"estimated", fraction:.05, nodes_done:2, nodes_total:8, nodes_cached:4,
    node:"6", node_class:"KSampler", cold:true});
labels.length=0;
node.onDrawForeground(ctx);
assert(labels.includes("2 / 8 nodes · 4 cached"), "queue text clears when the payload has none");
emit("reconnecting");
labels.length=0;
node.onDrawForeground(ctx);
assert(labels.includes("Disconnected"));
emit("workflow.eta", {state:"done",elapsed:12.4,finish_ts:Date.now()/1000,nodes_done:8,nodes_total:8});
labels.length=0;
node.onDrawForeground(ctx);
assert(labels.includes("Completed") && labels.includes("13 s"));
emit("workflow.eta", {state:"aborted"});
labels.length=0;node.onDrawForeground(ctx);
assert(labels.includes("Stopped / failed"));
const cardColors = () => cardRects.filter(r => r[2]===12 && r[3]===158 && r[5]===100).map(r => r[0]);
const expectCard = (detail, color) => { cardRects.length=0; emit("workflow.eta", detail); node.onDrawForeground(ctx);
    assert(cardColors().includes(color), "card color "+color+" for confidence="+detail.confidence+" got "+cardColors()); };
expectCard({state:"running", remaining:65, elapsed:3, confidence:"lower-bound", lower_bound:true, fraction:.05, nodes_done:2, nodes_total:8}, "#e5484d");
expectCard({state:"running", remaining:65, elapsed:3, confidence:"estimated", workload_approximate:true, fraction:.05}, "#f76b15");
expectCard({state:"running", remaining:65, elapsed:3, confidence:"estimated", fraction:.05}, "#ffd43b");
expectCard({state:"running", remaining:65, elapsed:3, confidence:"learned", tiers:{"node-exact":2}, fraction:.05}, "#1a9e4b");
expectCard({state:"running", remaining:65, elapsed:3, confidence:"learned", tiers:{"node-class":2}, fraction:.05}, "#9ce09c");
labels.length=0; node.onDrawForeground(ctx);
assert(labels.includes("ETA confidence") && labels.includes("+") && labels.includes("\u2212") && !labels.includes("ETA") && !labels.includes("confidence"), "ladder labels: ETA confidence above the blocks, + / \u2212 kept: "+labels.slice(-8));
const ladderEmojis=vm.runInContext("WORKFLOW_CONFIDENCE_EMOJIS",sandbox);
assert(ladderEmojis.length===5 && ladderEmojis.every(e=>labels.includes(e)), "one smiley per confidence level: "+labels.filter(l=>ladderEmojis.includes(l)));
const stripX = node.size[0]/node.properties.ui_scale - 72;
cardRects.length = 0; node.onDrawForeground(ctx);
const ladder = () => cardRects.filter(r => r[2]===stripX && r[5]===20).map(r => [r[0], r[1], r[3]]);
let lad = ladder();
assert(lad.length === 5, "five ladder blocks: "+lad.length);
assert(lad.map(r=>r[0]).join(",") === "#1a9e4b,#9ce09c,#ffd43b,#f76b15,#e5484d", "ladder green->red top to bottom: "+lad.map(r=>r[0]));
assert(lad.map(r=>r[2]).join(",") === "158,178,198,218,238", "ladder stacked: "+lad.map(r=>r[2]));
// shine: the block matching the current confidence is full-alpha with a white outline
cardRects.length = 0; strokeRects.length = 0;
emit("workflow.eta", {state:"running", remaining:65, elapsed:3, confidence:"learned", tiers:{"node-exact":2}, fraction:.05});
node.onDrawForeground(ctx);
lad = ladder();
assert(lad[0][1] === 1 && lad.slice(1).every(r => r[1] === 0.35), "deep-green block shines for node-exact: "+JSON.stringify(lad));
assert(strokeRects.some(r => r[0] === "#ffffff" && r[1] === stripX+1 && r[2] === 159 && r[3] === 58 && r[4] === 18), "shine outline on active block: "+JSON.stringify(strokeRects));
cardRects.length = 0; strokeRects.length = 0;
emit("workflow.eta", {state:"running", remaining:65, elapsed:3, confidence:"lower-bound", lower_bound:true, fraction:.05});
node.onDrawForeground(ctx);
lad = ladder();
assert(lad[4][1] === 1 && lad[4][0] === "#e5484d" && lad.slice(0,4).every(r => r[1] === 0.35), "red block shines for lower-bound: "+JSON.stringify(lad));
assert(strokeRects.some(r => r[0] === "#ffffff" && r[2] === 239), "shine outline on red block: "+JSON.stringify(strokeRects));
labels.length=0;
emit("workflow.eta", {state:"running", remaining:150, low:100, high:200, lower_bound:true, elapsed:5, confidence:"lower-bound", fraction:.1, nodes_done:1, nodes_total:5, eta_detail:{unpriced_nodes:[{node:"9",class:"Magik.H3ReferenceToVideo"}], provisional_remaining:150}});
node.onDrawForeground(ctx);
assert(labels.includes("Known ≥ 1m 40s"), "lower-bound top label: "+labels.filter(l=>l.includes("Known")));
assert(labels.includes("≈ 1m 40s – 3m 20s"), "provisional range in card: "+labels.filter(l=>l.includes("–")));
labels.length=0;
emit("workflow.eta", {state:"running", remaining:65, elapsed:3, confidence:"estimated", fraction:.05, nodes_done:2, nodes_total:8});
node.onDrawForeground(ctx);
assert(labels.includes("≈ 1m 5s") && !labels.some(l=>l.includes("–")), "full estimate stays a point value");
// UI refinements: ETA confidence label above the ladder, per-level smileys, taller progress bar,
// per-theme active-node highlight, header-button tooltips, right-side "Detailed Data" toggle.
const stripXNow = node.size[0]/node.properties.ui_scale - 72;
const cap=[]; const prevFillText=ctx.fillText;
ctx.fillText=function(t,x,y){ labels.push(t); cap.push({t,x,y,color:this.fillStyle,font:this.font}); };
emit("workflow.eta",{state:"running",remaining:65,elapsed:3,confidence:"learned",tiers:{"node-exact":2},fraction:.4,nodes_done:2,nodes_total:8,node:"6",node_class:"KSampler"});
node.onDrawForeground(ctx);
const etaLabel=cap.find(r=>r.t==="ETA confidence");
assert(etaLabel && etaLabel.y===154 && etaLabel.x===stripXNow+30 && etaLabel.y<158, "ETA confidence text above the colored ladder: "+JSON.stringify(etaLabel));
assert(cap.some(r=>r.t==="+"&&r.y===174) && cap.some(r=>r.t==="\u2212"&&r.y===250), "+ and \u2212 markers stay on the ladder");
const emojis=vm.runInContext("WORKFLOW_CONFIDENCE_EMOJIS",sandbox);
assert(cap.filter(r=>emojis.includes(r.t)).length===5, "smiley drawn beside every ladder rung");
const currentLabel=cap.find(r=>r.t==="Current: KSampler (#6)");
assert(currentLabel && currentLabel.font==="bold 12px sans-serif" && currentLabel.color===vm.runInContext("WORKFLOW_ETA_THEMES.ocean.node",sandbox), "active node name highlighted: "+JSON.stringify(currentLabel));
for(const themeName of ["ocean","midnight","graphite","forest","ember","amethyst","paper"]){
    node.setWorkflowETATheme(themeName); cap.length=0; node.onDrawForeground(ctx);
    const themed=cap.find(r=>r.t==="Current: KSampler (#6)");
    assert(themed && themed.color===vm.runInContext("WORKFLOW_ETA_THEMES["+JSON.stringify(themeName)+"].node",sandbox), themeName+" active-node highlight color: "+(themed&&themed.color));
}
node.setWorkflowETATheme("ocean");
const barFills=[]; const prevFillRect=ctx.fillRect;
ctx.fillRect=function(...a){ barFills.push(a); return prevFillRect.apply(this,a); };
node.onDrawForeground(ctx);
ctx.fillRect=prevFillRect;
assert(barFills.some(a=>a[0]===18&&a[1]===279&&a[2]>0&&a[3]===14), "progress bar height doubled to 14px: "+JSON.stringify(barFills.filter(a=>a[1]===279)));
const headerTips=[[node.size[0]-96,"Open the browser panel in a new window"],[node.size[0]-64,"Open the desktop panel (local machine only)"],[node.size[0]-30,"Workflow ETA settings"]];
for(const [tx,tip] of headerTips){
    node.onMouseMove({},[tx,22]); labels.length=0; node.onDrawForeground(ctx);
    assert(labels.includes(tip), "tooltip on header button at x="+tx+": "+labels.slice(-3));
}
node.onMouseMove({},[100,200]); labels.length=0; node.onDrawForeground(ctx);
assert(!headerTips.some(([,tip])=>labels.includes(tip)), "no tooltip away from the header buttons");
node.onMouseMove({},[node.size[0]-30,22]); node.onMouseLeave(); labels.length=0; node.onDrawForeground(ctx);
assert(!labels.includes("Workflow ETA settings"), "tooltip cleared on mouse leave");
ctx.fillText=prevFillText;
const uiNode=new NodeType(); uiNode.onNodeCreated(); uiNode.onAdded();
const uiCap=[]; ctx.fillText=function(t,x,y){ labels.push(t); uiCap.push({t,x,y}); };
uiNode.onDrawForeground(ctx);
const ddLabel=uiCap.find(r=>r.t==="Detailed Data");
assert(ddLabel && ddLabel.x===uiNode.size[0]-54 && ddLabel.y===uiNode.size[1]-16, "Detailed Data label on the right next to its button: "+JSON.stringify(ddLabel));
assert(!uiCap.some(r=>/verbose log/i.test(r.t)), "old verbose-log toggle label removed");
uiNode.onMouseDown({button:0},[uiNode.size[0]-120,uiNode.size[1]-20]);
assert(uiNode.properties.logs_visible===true, "clicking the label toggles detailed data too");
const uiMenu=[]; uiNode.getExtraMenuOptions(null,uiMenu);
assert(uiMenu.some(i=>i.content==="Hide detailed data") && !uiMenu.some(i=>/verbose log/i.test(i.content)), "context menu uses the new name");
ctx.fillText=prevFillText;
uiNode.onRemoved();
console.log("PASS: ETA confidence label above the ladder with smileys, per-theme active-node color, header tooltips, 14px progress bar, right-side Detailed Data toggle");

openedWindows.length = 0;
node.onMouseDown({button:0}, [node.size[0] - 96, 22]);
assert(openedWindows.length === 1 && openedWindows[0][0] === "/workflow/eta/panel" && openedWindows[0][1] === "workflow-eta-panel", "browser panel button opens /workflow/eta/panel: " + JSON.stringify(openedWindows));
openedWindows.length = 0;
node.onMouseDown({button:0}, [node.size[0] - 64, 22]);
assert(openedWindows.length === 0, "clock button must not open the browser panel");
node.onResize([100,100]);
// Scale presets resize the panel and persist through properties/configuration.
const menu = [];
node.getExtraMenuOptions(null, menu);
const scaling = menu.find(item => item.content.startsWith("Scale UI"));
assert(scaling && scaling.submenu.options.length === 9);
const originalSize = [...node.size];
scaling.submenu.options.find(item => item.content === "200%").callback();
assert(node.properties.ui_scale === 2);
assert(node.size[0] === originalSize[0] * 2 && node.size[1] === originalSize[1] * 2);
node.onDrawForeground(ctx);
assert.deepStrictEqual(transforms.at(-1), [2,2]);
const restored = new NodeType();
restored.onNodeCreated();
restored.properties = JSON.parse(JSON.stringify(node.properties));
restored.size = [...node.size];
restored.onConfigure();
assert(restored.properties.ui_scale === 2 && restored.size[1] === node.size[1]);
restored.onPropertyChanged("ui_scale", 3);
assert(restored.size[1] === node.size[1] * 1.5);
restored.onPropertyChanged("ui_scale", NaN);
assert(restored.properties.ui_scale === 1);
restored.setWorkflowUIScale(99);
assert(restored.properties.ui_scale === 3);
restored.setWorkflowUIScale(0.01);
assert(restored.properties.ui_scale === 0.125, "scale clamps to the 12.5% minimum: " + restored.properties.ui_scale);
// litegraph configure() assigns size before properties and fires onPropertyChanged per property
const loaded = new NodeType();
loaded.onNodeCreated();
loaded.onAdded();
loaded.size = [1620, 1476];
for (const k of ["ui_scale", "logs_visible", "bar_animation", "theme"]) {
    loaded.properties[k] = { ui_scale: 3, logs_visible: false, bar_animation: "stripes", theme: "ocean" }[k];
    loaded.onPropertyChanged(k, loaded.properties[k]);
}
loaded.onConfigure();
assert(loaded.properties.ui_scale === 3 && loaded.size[0] === 1620 && loaded.size[1] === 1476, "reload at 300% keeps size: " + loaded.size);
node.onRemoved();
console.log("PASS: Python-defined node decoration, event updates, display rendering, disconnect, completion, interruption, scaling and persistence");

class Element {
    constructor(tag) { this.value=""; this.tagName = tag; this.children = []; this.style = {cssText:""}; this.events = {}; this.attrs = {}; this.isConnected = false; }
    replaceChildren(...items) { this.children=[];this.append(...items); }
    setAttribute(key,value) { this.attrs[key] = value; }
    append(...items) { for (const item of items) { this.children.push(item); item.parent = this; item.isConnected = true; } }
    addEventListener(name,fn) { (this.events[name] ??= []).push(fn); }
    dispatch(name) { for (const fn of this.events[name] ?? []) fn({target:this,stopPropagation(){},clientX:10,clientY:10}); }
    showModal() { this.open = true; }
    focus() { this.focused = true; }
    close() { this.open = false; this.dispatch("close"); }
    remove() { this.isConnected = false; if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); }
    getBoundingClientRect() { return {left:0,right:340,top:0,bottom:300}; }
}
sandbox.document = {hidden:false,addEventListener(){},createElement: tag => new Element(tag), body: new Element("body")};
const findElement = (root,tag) => root.tagName === tag ? root : root.children.map(child => findElement(child,tag)).find(Boolean);
const settingsNode = new NodeType(); settingsNode.onNodeCreated(); settingsNode.setWorkflowUIScale(2);
assert(settingsNode.onMouseDown({button:0},[10,10]) === undefined);
assert(settingsNode.onMouseDown({button:0},[settingsNode.size[0]-60,40]) === true);
const dialog = settingsNode._workflowSettingsDialog;
assert(dialog.open && dialog.attrs["aria-label"] === "Workflow ETA settings");
const dropdown = findElement(dialog,"select");
assert(dropdown.children.length === 7);
assert.deepStrictEqual(dropdown.children.map(item=>item.textContent),["Ocean","Midnight","Graphite","Forest","Ember","Amethyst","Paper"]);
dropdown.value="paper"; dropdown.dispatch("change");
assert(settingsNode.properties.theme === "paper" && settingsNode.bgcolor === "#f4f7f9");
assert(dialog.style.backgroundColor === settingsNode.bgcolor);
const slider = findElement(dialog,"input"); slider.value="1.5"; slider.dispatch("input");
assert(settingsNode.properties.ui_scale === 1.5);
assert(findElement(dialog,"output").textContent === "150%");
const saved = new NodeType(); saved.onNodeCreated(); saved.properties=JSON.parse(JSON.stringify(settingsNode.properties));saved.size=[...settingsNode.size];saved.onConfigure();
assert(saved.properties.theme === "paper" && saved.bgcolor === settingsNode.bgcolor && saved.properties.ui_scale === 1.5);
settingsNode.onRemoved();assert(!dialog.isConnected && settingsNode._workflowSettingsDialog === null);
saved.setWorkflowETATheme("invalid");assert(saved.properties.theme === "ocean");
console.log("PASS: scaled gear hit area, settings slider, seven themes, live palette, workflow persistence, removal cleanup");
// "Copy to comfyui.log" toggle in the settings dialog drives the backend console flag.
const copyNode = new NodeType(); copyNode.onNodeCreated(); copyNode.onAdded();
const copyCalls = [];
const previousCopyFetch = api.fetchApi;
api.fetchApi = async (...args) => { copyCalls.push(args); return { ok: true, json: async () => ({ ok: true, copy_to_log: false }) }; };
copyNode.onMouseDown({button:0},[copyNode.size[0]-30,20]);
const copyDialog = copyNode._workflowSettingsDialog;
const latestCopy = () => vm.runInContext("latest.copy_to_log", sandbox);
const findCheckbox = root => root.tagName === "input" && root.type === "checkbox" ? root : root.children.map(findCheckbox).find(Boolean);
const checkbox = findCheckbox(copyDialog);
const copyLabel = copyDialog.children.find(c => c.tagName === "label" && c.children.includes(checkbox));
assert(checkbox && copyLabel && copyLabel.children.some(e => e.textContent === "Copy to comfyui.log"), "settings has a 'Copy to comfyui.log' checkbox");
assert(checkbox.attrs["aria-label"] === "Copy to comfyui.log");
assert(checkbox.checked === true, "toggle defaults to ON");
const mirrorNode = new NodeType(); mirrorNode.onNodeCreated(); mirrorNode.onAdded();
checkbox.checked = false; checkbox.dispatch("change");
assert(copyNode.properties.copy_to_log === false && mirrorNode.properties.copy_to_log === false, "toggle mirrors to every display");
assert(copyCalls.some(c => c[0] === "/workflow/eta/copy_log" && c[1].method === "POST" && c[1].body === JSON.stringify({enabled:false})), "toggle posts to /workflow/eta/copy_log: " + JSON.stringify(copyCalls));
emit("workflow.eta", {state:"idle", copy_to_log:true});
assert(copyNode.properties.copy_to_log === true && mirrorNode.properties.copy_to_log === true, "server payload syncs the toggle on every display");
copyNode.onConfigure();
copyNode.onPropertyChanged("copy_to_log", false);
assert(copyNode.properties.copy_to_log === false, "property changes route through the toggle");
assert(copyCalls.some(c => c[1].body === JSON.stringify({enabled:false})), "property change posts enabled:false");
api.fetchApi = previousCopyFetch;
copyNode.onRemoved(); mirrorNode.onRemoved();
console.log("PASS: settings 'Copy to comfyui.log' toggle posts the backend flag, mirrors all displays and syncs from server payloads");


const panelNode = new NodeType(); panelNode.onNodeCreated(); panelNode.onAdded();
cardRects.length = 0; panelNode.onDrawForeground(ctx);
assert(cardRects.some(r => r[2] === 540 - 78 && r[3] === 8 && r[4] === 28 && r[5] === 28), "panel button drawn left of the settings gear");
const previousPanelFetch = api.fetchApi; const panelCalls = [];
api.fetchApi = async (...args) => { panelCalls.push(args); return { ok: true, json: async () => ({ ok: true }) }; };
assert(panelNode.onMouseDown({button: 0}, [panelNode.size[0] - 64, 22]) === true);
assert(panelCalls.some(c => c[0] === "/workflow/eta/open_panel" && c[1] && c[1].method === "POST"), "panel button posts /workflow/eta/open_panel");
assert(panelNode.onMouseDown({button: 0}, [panelNode.size[0] - 30, 20]) === true, "gear hit area unchanged");
assert(panelNode._workflowSettingsDialog?.open, "gear still opens settings");
api.fetchApi = previousPanelFetch; panelNode.onRemoved();
console.log("PASS: panel button drawn beside the settings gear and posts to /workflow/eta/open_panel");


const animationNode = new NodeType(); animationNode.onNodeCreated(); animationNode.onAdded();
const frames=[];
sandbox.requestAnimationFrame = callback => { frames.push(callback); return frames.length; };
emit("workflow.eta", {state:"running",remaining:10,fraction:.4,confidence:"estimated",elapsed:2});
assert(frames.length===1);
const rects=[];const oldFill=ctx.fillRect;ctx.fillRect=(...args)=>rects.push(args);
for(const style of ["static","stripes","shimmer","pulse","scanner","comet","wave","rainbow"]){
    animationNode.setWorkflowBarAnimation(style);rects.length=0;animationNode.onDrawForeground(ctx);
    assert(rects.some(rect=>rect[0]===18 && rect[1]===279 && Math.abs(rect[2]-(540-36)*.4)<.0001));
}
ctx.fillRect=oldFill;
animationNode.onMouseDown({button:0},[animationNode.size[0]-30,20]);
const animationSelect=findElement(animationNode._workflowSettingsDialog,"select");
const findAnimation=root=>root.attrs?.["aria-label"]==="Progress bar animation"?root:root.children.map(findAnimation).find(Boolean);
const options=findAnimation(animationNode._workflowSettingsDialog);
assert(options.children.length===8);options.value="pulse";options.dispatch("change");
assert(animationNode.properties.bar_animation==="pulse");
const reloaded=new NodeType();reloaded.onNodeCreated();reloaded.properties=JSON.parse(JSON.stringify(animationNode.properties));reloaded.onConfigure();
assert(reloaded.properties.bar_animation==="pulse");
// Each stop condition prevents a queued frame from rescheduling itself.
let last=frames.at(-1);const count=frames.length;
sandbox.document.hidden=true;last(1000);assert(frames.length===count);
sandbox.document.hidden=false;animationNode.setWorkflowBarAnimation("wave");
last=frames.at(-1);const reducedCount=frames.length;motionPreference.matches=true;last(2000);assert(frames.length===reducedCount);
motionPreference.matches=false;animationNode.setWorkflowBarAnimation("scanner");
last=frames.at(-1);const doneCount=frames.length;emit("workflow.eta",{state:"done",elapsed:10});last(3000);assert(frames.length===doneCount);
animationNode.onRemoved();
console.log("PASS: eight animation styles preserve fill extent, settings/persistence, hidden-tab/reduced-motion/completion scheduling");

const logNode = new NodeType();logNode.onNodeCreated();logNode.onAdded();
const hiddenHeight=logNode.size[1];
assert(!logNode.properties.logs_visible);
assert(logNode.onMouseDown({button:0},[logNode.size[0]-30,logNode.size[1]-20])===true);
assert(logNode.properties.logs_visible && logNode.size[1]===hiddenHeight+480);
const logData=Array.from({length:30},(_,i)=>({id:i+1,ts:1700000000+i,message:"Diagnostic entry "+i+" : "+"details ".repeat(8)}));
emit("workflow.eta",{state:"running",remaining:1,elapsed:1,log_session:"server-a",logs:logData});
labels.length=0;logNode.onDrawForeground(ctx);
assert(labels.some(label=>label.startsWith("Verbose log · 30")));
assert(labels.some(label=>label.includes("Diagnostic entry 29")));
const cachedRows=logNode._workflowLogCache;
logNode.onDrawForeground(ctx);assert(logNode._workflowLogCache===cachedRows);
logNode.onMouseDown({button:0},[logNode.size[0]-95,476]);
assert(logNode._workflowLogScroll>0);
logNode.onMouseDown({button:0},[logNode.size[0]-33,476]);assert(logNode._workflowLogScroll===0);
// Replayed/delta entries are deduplicated.
emit("workflow.eta",{state:"done",elapsed:2,log_session:"server-a",logs:logData.slice(-2)});
labels.length=0;logNode.onDrawForeground(ctx);assert(labels.includes("Verbose log · 30"));
const logRestored=new NodeType();logRestored.onNodeCreated();
logRestored.properties=JSON.parse(JSON.stringify(logNode.properties));logRestored.size=[...logNode.size];logRestored.onConfigure();
assert(logRestored.properties.logs_visible && logRestored.size[1]===logNode.size[1]);
logRestored.setWorkflowUIScale(2);assert(logRestored.size[1]===logNode.size[1]*2);
logRestored.onMouseDown({button:0},[logRestored.size[0]-60,logRestored.size[1]-40]);
assert(!logRestored.properties.logs_visible && logRestored.size[1]===hiddenHeight*2);
emit("workflow.eta",{state:"idle",log_session:"server-b",logs:[{id:1,ts:1700000010,message:"Restarted backend"}]});
labels.length=0;logNode.onDrawForeground(ctx);assert(labels.includes("Verbose log · 1"));
const lots=Array.from({length:300},(_,i)=>({id:i+2,ts:1700000000+i,message:"Entry "+i}));
emit("workflow.eta",{state:"idle",log_session:"server-b",logs:lots});
labels.length=0;logNode.onDrawForeground(ctx);assert(labels.includes("Verbose log · 250"));
logNode.onMouseDown({button:0},[logNode.size[0]-30,logNode.size[1]-20]);
assert(!logNode.properties.logs_visible && logNode.size[1]===hiddenHeight);
logNode.onRemoved();
console.log("PASS: bottom-right log toggle, expanded layout, wrapping/cache, browsing, persistence/scaling, deduplicated bounded logs and backend restart reset");

// Semantic category priority, wrapped rows and live theme changes.
vm.runInContext(`
    for (const [message,kind] of [
        ["startup: wrapped instance send_sync","info"],
        ["run abc: predicted 4s","run"],
        ["node 6 KSampler: 4s","node"],
        ["run done: actual 4s","success"],
        ["  ETA check @ 1s: predicted 3s","timing"],
        ["node 6: insufficient calibration; ETA is a lower bound","warning"],
        ["run discarded, not recorded (interrupted)","warning"],
        ["history save failed; run completed","error"]
    ]) { if(workflowLogKind(message)!==kind) throw Error(message); }
    function luminance(color) {
        const values=color.slice(1).match(/../g).map(v=>parseInt(v,16)/255)
            .map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
        return values[0]*.2126+values[1]*.7152+values[2]*.0722;
    }
    for(const [key,palette] of Object.entries(WORKFLOW_LOG_PALETTES)) {
        const bg=luminance(WORKFLOW_ETA_THEMES[key].bg);
        for(const color of Object.values(palette)) {
            const fg=luminance(color);
            if((Math.max(bg,fg)+.05)/(Math.min(bg,fg)+.05)<4.5) throw Error(key+" low contrast: "+color);
        }
    }
    mergeWorkflowLogs({log_session:"palette-test",logs:[{id:1,ts:1700000000,message:"history save failed; "+"x".repeat(100)}]});
    const cacheNode={properties:{theme:"paper"}};
    const rows=workflowLogRows(cacheNode,300);
    if(rows.length<2 || rows.some(row=>row.kind!=="error")) throw Error("wrapped severity lost");
    const painted=[];
    cacheNode.properties.logs_visible=true;
    const fakeCtx={measureText(t){return {width:t.length*6};},fillRect(){},save(){},restore(){},beginPath(){},rect(){},clip(){}};
    drawWorkflowLogs(fakeCtx,cacheNode,WORKFLOW_ETA_THEMES.paper,350,972,(t,x,y,font,color)=>painted.push([t,color]));
    if(!painted.some(([t,c])=>t.includes("[ERROR]") && c===WORKFLOW_LOG_PALETTES.paper.error)) throw Error("paper palette not rendered");
    cacheNode.properties.theme="ocean";painted.length=0;
    drawWorkflowLogs(fakeCtx,cacheNode,WORKFLOW_ETA_THEMES.ocean,350,972,(t,x,y,font,color)=>painted.push([t,color]));
    if(!painted.some(([t,c])=>t.includes("[ERROR]") && c===WORKFLOW_LOG_PALETTES.ocean.error)) throw Error("theme switch stale colors");
`,sandbox);
console.log("PASS: seven dedicated log palettes, semantic severity and labels, wrapping, live theme changes, 4.5:1 minimum text contrast");

const watchedRows=Array.from({length:125},(_,i)=>({id:String(i),node:"6",class:"KSampler",group:"Literal",parameter:i===0?"steps":"value_"+i,value:i===0?"40":"<safe> "+i,previous:i===0?"20":"<safe> "+i,change:i===0?"changed":"same"}));
const watchedPayload={state:"running",prompt_id:"new",watched:{prompt_id:"new",baseline_prompt:"old",rows:watchedRows,nodes:{"6":{class:"KSampler",predicted:20,initial_predicted:18,initial_tier:"node-class",samples:4,low:15,high:25,calibration:{axis:"steps"},actual:null,tier:"step-scaled",cached:false,unresolved:false}},previous_nodes:{"6":{class:"KSampler",predicted:10,actual:11}}}};
const inspectNode=new NodeType();inspectNode.onNodeCreated();inspectNode.onAdded();inspectNode.setWorkflowLogVisible(true);
emit("workflow.eta",watchedPayload);
labels.length=0;inspectNode.onDrawForeground(ctx);
assert(labels.some(t=>t.includes("Watched data · 125")));
const fullInspectHeight=inspectNode.size[1];
inspectNode.onMouseDown({button:0},[30,fullInspectHeight-288]);
assert(inspectNode.properties.watch_collapsed && inspectNode.size[1]===fullInspectHeight-220);
inspectNode.onMouseDown({button:0},[30,inspectNode.size[1]-68]);
assert(!inspectNode.properties.watch_collapsed && inspectNode.size[1]===fullInspectHeight);
inspectNode.onMouseDown({button:0},[30,fullInspectHeight-266]);
assert(inspectNode.properties.watch_changes_only);
labels.length=0;inspectNode.onDrawForeground(ctx);assert(labels.some(t=>t.includes("Watched data · 1")));
inspectNode.onMouseDown({button:0},[inspectNode.size[0]-50,fullInspectHeight-288]);
const inspector=sandbox.document.body.children.at(-1);assert(inspector.open);
const inspectControls=inspector.children.find(e=>e.tagName==="div" && e.children.some(c=>c.tagName==="input"));
const inspectSearch=inspectControls.children.find(e=>e.tagName==="input");
const inspectSelects=inspectControls.children.filter(e=>e.tagName==="select");
inspectSelects[0].value="values";inspectSelects[1].value="all";inspectSelects[2].value="All groups";inspectSearch.value="";
inspectSearch.dispatch("input");
const inspectTable=inspector.children.at(-1).children[0];
assert(inspectTable.children[1].children.length===100);
inspectSelects[1].value="changed";inspectSelects[1].dispatch("input");
assert(inspectTable.children[1].children.length===1);
assert(inspectTable.children[1].children[0].children.some(e=>e.textContent==="steps"));
inspectSelects[0].value="timing";inspectSelects[0].dispatch("input");
assert(inspectTable.children[1].children[0].children.some(e=>e.textContent==="+10.00 s"));
assert(inspectTable.children[1].children[0].children.some(e=>e.textContent==="18.00 s"));
assert(inspectTable.children[1].children[0].children.some(e=>e.textContent==="4"));
assert(inspectTable.children[1].children[0].children.some(e=>e.textContent==="15.00 s – 25.00 s"));
assert(inspectTable.children[1].children[0].title.includes('steps'));
inspectSelects[1].value="all";inspectSelects[0].value="values";inspectSearch.value="<safe>";inspectSearch.dispatch("input");
assert(inspectTable.children[1].children.some(r=>r.children.some(e=>String(e.textContent).includes("<safe>"))));
emit("workflow.eta",{...watchedPayload,watched:{...watchedPayload.watched,rows:watchedRows.slice(0,1)}});
assert(inspectSearch.value==="<safe>");
inspectNode.onRemoved();assert(!inspector.isConnected);
console.log("PASS: watched table, collapse/resize, changed filter, searchable inspector, pagination, safe value rendering, timing deltas, live updates and cleanup");

const explained=new NodeType();explained.onNodeCreated();explained.onAdded();
emit("workflow.eta",{state:"running",remaining:0,elapsed:231,confidence:"lower-bound",lower_bound:true,finish_ts:Date.now()/1000,eta_detail:{known_remaining:0,provisional_remaining:1616,timing_message:"First step done; regular speed still unknown",coverage_message:"1 nodes still have no duration",unpriced_nodes:[{node:"d",class:"VAEDecode"}],provisional_notes:["First-step guess includes startup; may be high"],graph_incomplete:false}});
labels.length=0;explained.onDrawForeground(ctx);
assert(labels.includes("Known ≥ 0 s"));
assert(labels.some(t=>t.includes("Provisional full remaining estimate")));
assert(labels.some(t=>t.includes("1 nodes unpriced")));
assert(labels.some(t=>t.includes("First-step guess includes startup")));
emit("workflow.eta",{state:"running",remaining:60,elapsed:241,confidence:"estimated",eta_detail:{provisional_remaining:60,timing_message:"Sampling: provisional speed (1–2 intervals)",unpriced_nodes:[],provisional_notes:[],graph_incomplete:false}});
labels.length=0;explained.onDrawForeground(ctx);
assert(labels.some(t=>t==="Full remaining estimate"));
assert(!labels.some(t=>t.includes("startup")));
explained.onRemoved();
console.log("PASS: explicit known subtotal, provisional full ETA/finish, unpriced count, startup caveat and regular-step replacement text");

const datesNode=new NodeType();datesNode.onNodeCreated();
emit("workflow.eta",{state:"running",start_ts:1700000000,expected_total:3600,expected_total_incomplete:true,elapsed:60,remaining:100,lower_bound:true});
labels.length=0;datesNode.onDrawForeground(ctx);
assert(labels.some(t=>t.startsWith("Started: ") && t!=="Started: —"));
assert(labels.some(t=>t.startsWith("Expected total")));
emit("workflow.eta",{state:"done",start_ts:1700000000,expected_total:1800,elapsed:1800,finish_ts:1700001800});
labels.length=0;datesNode.onDrawForeground(ctx);assert(labels.includes("Actual total") && labels.includes("30m 0s"));
datesNode.onRemoved();
console.log("PASS: localized start date/time, expected total with incomplete label, actual total on completion");

const prominent=new NodeType();prominent.onNodeCreated();
const drawn=[];const oldText=ctx.fillText;ctx.fillText=function(t,x,y){drawn.push({t,x,y,font:this.font});};
emit("workflow.eta",{state:"running",remaining:600,elapsed:120,start_ts:Date.now()/1000-120,expected_total:720,eta_detail:{provisional_remaining:600,unpriced_nodes:[],provisional_notes:[]}});
prominent.onDrawForeground(ctx);
const totalHeading=drawn.find(r=>r.t==="Expected total"),finishHeading=drawn.find(r=>r.t==="Expected finish time");
assert(totalHeading && finishHeading && totalHeading.y===finishHeading.y && finishHeading.x>totalHeading.x);
assert(drawn.some(r=>r.t==="≈ 10m 0s" && r.font==="bold 38px sans-serif"));
assert(drawn.some(r=>r.t.startsWith("Elapsed:") && r.font==="bold 20px sans-serif"));
assert(drawn.some(r=>r.t==="≈ 12m 0s" && r.font==="bold 23px sans-serif"));
assert(prominent.size[0]===540);prominent.onResize([1,1]);
ctx.fillText=oldText;prominent.onRemoved();
console.log("PASS: prominent remaining/elapsed/total typography and expected finish positioned after total on the same row");

(async()=>{
    const diagnosticNode=new NodeType();diagnosticNode.onNodeCreated();
    diagnosticNode.onMouseDown({button:0},[diagnosticNode.size[0]-30,20]);
    const dlg=diagnosticNode._workflowSettingsDialog;
    const visit=(root,predicate)=>predicate(root)?root:root.children.map(e=>visit(e,predicate)).find(Boolean);
    const button=visit(dlg,e=>e.tagName==='button' && e.textContent==='Export diagnostic log (ZIP)');
    const count=visit(dlg,e=>e.tagName==='input' && e.type==='number');
    const status=visit(dlg,e=>e.attrs?.role==='status');
    assert(button && count.value==='20');
    count.value='0';await button.events.click[0]();assert(status.textContent==='Choose 1 to 100 runs.');
    let downloaded=false,revoked=false,requested='';
    sandbox.URL={createObjectURL(){return 'blob:test';},revokeObjectURL(){revoked=true;}};
    sandbox.setTimeout=callback=>callback();
    Element.prototype.click=function(){if(this.download==='Workflow_ETA_diagnostics.zip')downloaded=true;};
    const previousFetch=api.fetchApi;
    api.fetchApi=async path=>{requested=path;return {ok:true,blob:async()=>({})};};
    count.value='10';await button.events.click[0]();
    assert(requested==='/workflow/eta/diagnostics/export?limit=10' && downloaded && revoked && !button.disabled);
    assert(status.textContent.includes('RUN_SUMMARY.md'));
    api.fetchApi=async()=>({ok:false,status:409,json:async()=>({error:'Diagnostic recording is disabled'})});
    await button.events.click[0]();assert(status.textContent==='Diagnostic recording is disabled' && !button.disabled);
    let pendingSignal;
    api.fetchApi=async(path,options)=>new Promise((resolve,reject)=>{
        pendingSignal=options.signal;
        pendingSignal.addEventListener('abort',()=>reject(Object.assign(new Error('cancelled'),{name:'AbortError'})));
    });
    const pending=button.events.click[0]();
    diagnosticNode._workflowLogCache={rows:new Array(1000)};
    diagnosticNode.onRemoved();await pending;
    assert(pendingSignal.aborted && diagnosticNode._workflowLogCache===null);
    api.fetchApi=previousFetch;
    console.log('PASS: diagnostic export control, run-count validation, ZIP download, URL cleanup and readable server errors');

    // Desktop-panel launch failures reach the user as a toast (server message verbatim); success is silent.
    const launchNode=new NodeType();launchNode.onNodeCreated();launchNode.onAdded();
    const toasts=[];app.extensionManager={toast:{add:message=>toasts.push(message)}};
    const clickPanel=async()=>{launchNode.onMouseDown({button:0},[launchNode.size[0]-64,22]);for(let i=0;i<5;i++)await new Promise(resolve=>setImmediate(resolve));};
    api.fetchApi=async()=>({ok:false,status:404,json:async()=>({ok:false,error:'needs PySide6 (sudo pacman -S pyside6)'})});
    await clickPanel();assert(toasts.length===1 && toasts[0].severity==='warn' && toasts[0].detail==='needs PySide6 (sudo pacman -S pyside6)');
    api.fetchApi=async()=>{throw new Error('offline');};
    await clickPanel();assert(toasts.length===2 && /offline/.test(toasts[1].detail));
    api.fetchApi=async()=>({ok:true,json:async()=>({ok:true})});
    await clickPanel();assert(toasts.length===2);
    delete app.extensionManager;api.fetchApi=async()=>({ok:false,status:500,json:async()=>({error:'x'})});
    await clickPanel();assert(toasts.length===2);  // no toast service: console fallback, no throw
    api.fetchApi=previousFetch;launchNode.onRemoved();
    console.log('PASS: panel launch failures shown as a ComfyUI toast with the server message; success silent; console fallback');

    // The node reports its colour theme (on add, on change from the settings dialog or property panel, and on graph
    // load) so every panel can follow it; a failing request never breaks the node.
    const themeCalls = [];
    api.fetchApi = async (url, options) => { themeCalls.push({ url, method: options && options.method, body: options && options.body }); return { ok: true, json: async () => ({ ok: true }) }; };
    const themeNode = new NodeType(); themeNode.onNodeCreated();
    const lastReport = () => JSON.parse(themeCalls[themeCalls.length - 1].body).theme;
    themeCalls.length = 0; themeNode.onAdded();
    assert(themeCalls.length === 1 && themeCalls[0].url === '/workflow/eta/theme' && themeCalls[0].method === 'POST' && lastReport() === 'ocean');
    themeNode.setWorkflowETATheme('forest'); assert(lastReport() === 'forest');
    themeNode.properties.theme = 'amethyst'; themeNode.onConfigure(); assert(lastReport() === 'amethyst');  // graph load; also ends the restoring phase
    themeNode.onPropertyChanged('theme', 'ember'); assert(lastReport() === 'ember');  // property panel edit
    themeNode.setWorkflowETATheme('not-a-theme'); assert(lastReport() === 'ocean', 'unknown themes are normalised before reporting');
    api.fetchApi = async () => { throw new Error('offline'); };
    themeNode.setWorkflowETATheme('paper'); await new Promise(resolve => setImmediate(resolve));  // no unhandled rejection
    api.fetchApi = () => { throw new Error('sync failure'); };
    themeNode.setWorkflowETATheme('midnight');  // a synchronous throw is contained too
    assert(themeNode.properties.theme === 'midnight');
    api.fetchApi = previousFetch; themeNode.onRemoved();
    console.log('PASS: node reports its theme on add, change and configure; unknown themes normalised; failures contained');

    // The server sends watched data in full at the start/end of a run and every ~15 s, otherwise only the parts that changed;
    // the node merges them. A missing `full` flag means an older server, whose data is complete.
    const peek = () => vm.runInContext("latest.watched", sandbox);
    const watchedRows = (n) => Array.from({ length: n }, (_, i) => ({ id: String(i), node: "6", class: "KSampler", group: "Literal", parameter: "p" + i, value: String(i), previous: String(i), change: "same" }));
    const shownCount = (node) => { labels.length = 0; node.onDrawForeground(ctx); const hit = labels.find(text => text.includes("Watched data · ")); return hit && hit.match(/Watched data · (\d+)/)[1]; };
    const mergeNode = new NodeType(); mergeNode.onNodeCreated(); mergeNode.onAdded(); mergeNode.setWorkflowLogVisible(true);
    const firstRows = watchedRows(30), nodesA = { "6": { class: "KSampler", predicted: 20 } }, nodesB = { "6": { class: "KSampler", predicted: 18, actual: 17 } };
    emit("workflow.eta", { state: "running", prompt_id: "w1", watched: { full: true, prompt_id: "w1", baseline_prompt: "w0", rows: firstRows, nodes: nodesA, previous_nodes: { "6": { class: "KSampler" } } } });
    assert.strictEqual(shownCount(mergeNode), "30");
    emit("workflow.eta", { state: "running", prompt_id: "w1", watched: { full: false, prompt_id: "w1", nodes: nodesB } });  // only nodes changed
    assert(peek().rows === firstRows && peek().nodes === nodesB && peek().baseline_prompt === "w0" && peek().previous_nodes["6"], "kept what did not change");
    assert.strictEqual(shownCount(mergeNode), "30");
    emit("workflow.eta", { state: "running", prompt_id: "w1", watched: { full: false, prompt_id: "w1", rows: watchedRows(5) } });  // rows changed
    assert.strictEqual(shownCount(mergeNode), "5");
    emit("workflow.eta", { state: "running", prompt_id: "w1" });  // the execution_start stub of the same run must not blank the data
    assert.strictEqual(shownCount(mergeNode), "5");
    emit("workflow.eta", { state: "running", prompt_id: "w-other" });  // a different run starts clean
    assert.strictEqual(peek(), undefined);
    emit("workflow.eta", { state: "running", prompt_id: "w2", watched: { prompt_id: "w2", rows: watchedRows(7), nodes: {}, previous_nodes: {} } });  // older server: no flag, complete
    assert.strictEqual(shownCount(mergeNode), "7");
    emit("workflow.eta", { state: "done", prompt_id: "w2", watched: { full: true, prompt_id: "w2", rows: watchedRows(9), nodes: {}, previous_nodes: {} } });
    assert.strictEqual(shownCount(mergeNode), "9");

    // A partial update with nothing to merge into fetches the complete data once, and is rate limited.
    const fetched = []; let clock = 1_000_000, statusBody = { watched: { full: true, prompt_id: "w3", rows: watchedRows(12), nodes: {}, previous_nodes: {}, baseline_prompt: null } };
    const realDate = sandbox.Date; sandbox.Date = class extends realDate { static now() { return clock; } };
    api.fetchApi = async (url) => { fetched.push(url); return { ok: true, json: async () => statusBody }; };
    const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); };
    emit("workflow.eta", { state: "running", prompt_id: "w3" });
    emit("workflow.eta", { state: "running", prompt_id: "w3", watched: { full: false, prompt_id: "w3", nodes: {} } });
    assert.strictEqual(peek(), undefined, "nothing to merge into yet");
    await settle();
    assert.deepStrictEqual(fetched, ["/workflow/eta/status"]);
    assert.strictEqual(shownCount(mergeNode), "12", "the fetched complete data is adopted");
    emit("workflow.eta", { state: "running", prompt_id: "w3", watched: { full: false, prompt_id: "w3", nodes: nodesB } });
    assert(peek().rows.length === 12 && peek().nodes === nodesB, "later partial updates merge into the fetched data");
    statusBody = {};  // the server has nothing for us: rate limit and failures must stay contained
    clock += 500; emit("workflow.eta", { state: "running", prompt_id: "w4" });
    emit("workflow.eta", { state: "running", prompt_id: "w4", watched: { full: false, prompt_id: "w4", nodes: {} } }); await settle();
    assert.strictEqual(fetched.length, 1, "no second fetch within 2 s");
    clock += 2000; emit("workflow.eta", { state: "running", prompt_id: "w4", watched: { full: false, prompt_id: "w4", nodes: {} } }); await settle();
    assert.strictEqual(fetched.length, 2); assert.strictEqual(peek(), undefined);
    const quietDebug = console.debug; console.debug = () => {};  // the node logs the contained failure at debug level
    api.fetchApi = async () => { throw new Error("offline"); };
    clock += 3000; emit("workflow.eta", { state: "running", prompt_id: "w4", watched: { full: false, prompt_id: "w4", nodes: {} } }); await settle();
    emit("workflow.eta", { state: "running", prompt_id: "w5", watched: { full: true, prompt_id: "w5", rows: watchedRows(3), nodes: {}, previous_nodes: {} } });
    clock += 3000; emit("workflow.eta", { state: "running", prompt_id: "w5", watched: { full: false, prompt_id: "w6", nodes: {} } }); await settle();
    assert.strictEqual(peek(), undefined, "a partial update for another run is never merged into this run's data");
    console.debug = quietDebug; sandbox.Date = realDate; api.fetchApi = previousFetch; mergeNode.onRemoved();
    console.log('PASS: partial watched updates merge into the current data; stubs keep the run; older servers stay complete; missing base is fetched once and rate limited');

    // "Copy to comfyui.log" shows what the SERVER has. A failed or refused request used to leave a checkbox that disagreed with the
    // server, which then snapped back to "checked" on the next update; now it reverts, and the server's answer wins.
    const settleCopy = async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve)); };
    const quietWarn = console.warn; console.warn = () => {};
    emit("workflow.eta", { state: "idle", copy_to_log: true });  // the server's state: ON
    const copyOwner = new NodeType(); copyOwner.onNodeCreated(); copyOwner.onAdded();
    copyOwner.onMouseDown({ button: 0 }, [copyOwner.size[0] - 30, 20]);
    const copyBox = findCheckbox(copyOwner._workflowSettingsDialog);
    assert(copyBox.checked === true, "the dialog opens with the server's value");
    api.fetchApi = async () => { throw new Error("offline"); };
    copyBox.checked = false; copyBox.dispatch("change");
    assert(copyOwner.properties.copy_to_log === false, "the change is shown at once");
    await settleCopy();
    assert(copyOwner.properties.copy_to_log === true && copyBox.checked === true, "a failed request reverts the node and the open dialog");
    api.fetchApi = async () => ({ ok: false, status: 500, json: async () => ({ ok: false }) });
    copyBox.checked = false; copyBox.dispatch("change"); await settleCopy();
    assert(copyOwner.properties.copy_to_log === true && copyBox.checked === true, "a refused request reverts too");
    api.fetchApi = async () => ({ ok: true, json: async () => ({ ok: true, copy_to_log: true }) });
    copyBox.checked = false; copyBox.dispatch("change"); await settleCopy();
    assert(copyOwner.properties.copy_to_log === true && copyBox.checked === true, "the server's answer wins over what was asked");
    api.fetchApi = async () => ({ ok: true, json: async () => ({ ok: true, copy_to_log: false }) });
    copyBox.checked = false; copyBox.dispatch("change"); await settleCopy();
    assert(copyOwner.properties.copy_to_log === false && copyBox.checked === false && latestCopy() === false, "a confirmed change stays");
    emit("workflow.eta", { state: "idle", copy_to_log: true });
    assert(copyBox.checked === true, "an open settings dialog follows the server's updates");
    let releaseSlow; const slowGate = new Promise(resolve => { releaseSlow = resolve; });
    api.fetchApi = async (url, options) => { const wanted = JSON.parse(options.body).enabled; if (wanted === false) await slowGate; return { ok: true, json: async () => ({ ok: true, copy_to_log: wanted }) }; };
    copyBox.checked = false; copyBox.dispatch("change");  // slow request
    copyBox.checked = true; copyBox.dispatch("change");   // newer request answers first
    await settleCopy(); releaseSlow(); await settleCopy();
    assert(copyOwner.properties.copy_to_log === true && copyBox.checked === true, "an older, slower answer does not overwrite the newer choice");
    console.warn = quietWarn; api.fetchApi = previousFetch; copyOwner.onRemoved();
    console.log('PASS: Copy to comfyui.log shows what the server has: failed or refused requests revert, the server answer wins, open dialogs follow, stale answers are ignored');
})().catch(error=>{console.error(error);process.exitCode=1;});

const yellowNode=new NodeType();yellowNode.onNodeCreated();
const yellowPaint=[];const previousPainter=ctx.fillText;ctx.fillText=function(t,x,y){yellowPaint.push({t,y,color:this.fillStyle});};
for(const theme of ["ocean","midnight","graphite","forest","ember","amethyst","paper"]){
 yellowNode.setWorkflowETATheme(theme);
 emit("workflow.eta",{state:"done",elapsed:60,expected_total:60,finish_ts:1700000000});
 yellowPaint.length=0;yellowNode.onDrawForeground(ctx);
 const expected=theme==="paper"?"#806000":"#ffe066";
 for(const y of [76,221,441])assert(yellowPaint.some(r=>r.y===y && r.color===expected),theme+" completed duration "+y);
 emit("workflow.eta",{state:"running",elapsed:10,remaining:50,expected_total:60,eta_detail:{provisional_remaining:50,unpriced_nodes:[],provisional_notes:[]}});
 yellowPaint.length=0;yellowNode.onDrawForeground(ctx);
 assert(!yellowPaint.some(r=>[76,221,441].includes(r.y)&&r.color===expected));
}
ctx.fillText=previousPainter;yellowNode.onRemoved();
console.log("PASS: completed duration values yellow in all seven themes; running values unchanged");

let fitMeasurements=0,largestFitInput=0;
sandbox.fitTestContext={measureText(value){fitMeasurements++;largestFitInput=Math.max(largestFitInput,value.length);return {width:value.length*6};}};
sandbox.fitTestValue='x'.repeat(200000);
const fitted=vm.runInContext('workflowWatchFit(fitTestContext,fitTestValue,100)',sandbox);
assert(fitted.endsWith('…') && fitted.length<=17 && fitMeasurements<20 && largestFitInput<=2048);
console.log('PASS: long watched values use bounded text measurement without quadratic substring churn');

// ---------------------------------------------------------------- Nodes 2.0 compatibility
// Classic mode must never create the DOM widget; Nodes 2.0 mode swaps the canvas display for a compact
// DOM widget and exposes the panel through the context menu (the canvas header buttons are unreachable there).
const vueTestNode = new NodeType(); vueTestNode.onNodeCreated(); vueTestNode.onAdded();
emit("workflow.eta", { state: "running", remaining: 65, elapsed: 3, confidence: "estimated", fraction: .4 });
assert(!(vueTestNode.widgets || []).some(w => w.name === "workflow_eta"), "no DOM widget in classic mode");
assert.strictEqual(vm.runInContext("workflowCanAnimate()", sandbox), true, "bar animation runs in classic mode");
sandbox.LiteGraph.vueNodesMode = true;
assert.strictEqual(vm.runInContext("workflowCanAnimate()", sandbox), false, "bar animation pauses under Nodes 2.0");
const vueFrames = []; sandbox.requestAnimationFrame = callback => { vueFrames.push(callback); return vueFrames.length; };
emit("workflow.eta", { state: "running", remaining: 65, finish_ts: Date.now() / 1000 + 65, elapsed: 3,
    confidence: "learned", tiers: { "node-exact": 2 }, fraction: .4, nodes_done: 2, nodes_total: 8, nodes_cached: 1, cold: true });
assert.strictEqual(vueFrames.length, 0, "no requestAnimationFrame work under Nodes 2.0");
const vueWidget = (vueTestNode.widgets || []).find(w => w.name === "workflow_eta");
assert(vueWidget && vueWidget.element, "DOM widget created under Nodes 2.0");
assert(vueWidget.serialize === false && vueWidget.options.serialize === false, "widget never serialized into widgets_values");
const view = vueTestNode._workflowDOMWidget;
assert.strictEqual(view.main.textContent, "≈ 1m 5s", "big ETA value with ≈ prefix: " + view.main.textContent);
assert.strictEqual(view.state.textContent, "Workflow running");
assert.strictEqual(view.label.textContent, "Estimated remaining time");
assert.strictEqual(view.nodes.textContent, "2 / 8 nodes · 1 cached");
emit("workflow.eta", { state: "running", remaining: 65, elapsed: 3, confidence: "estimated", fraction: .4,
    nodes_done: 2, nodes_total: 8, nodes_cached: 1, cold: true, queue: { pending: 3, projected: 4500, unpriced: 0 } });
assert.strictEqual(view.nodes.textContent, "2 / 8 nodes · 1 cached · 3 queued · all ≈ 1h 15m", "queue projection on the widget: " + view.nodes.textContent);
emit("workflow.eta", { state: "running", remaining: 65, elapsed: 3, confidence: "estimated", fraction: .4,
    nodes_done: 2, nodes_total: 8, nodes_cached: 1, cold: true, queue: { pending: 2, projected: null, unpriced: 2 } });
assert.strictEqual(view.nodes.textContent, "2 / 8 nodes · 1 cached · 2 queued · 2 unpriced", "unpriced queue count on the widget: " + view.nodes.textContent);
emit("workflow.eta", { state: "running", remaining: 65, elapsed: 3, confidence: "estimated", fraction: .4,
    nodes_done: 2, nodes_total: 8, nodes_cached: 1, cold: true });
assert.strictEqual(view.nodes.textContent, "2 / 8 nodes · 1 cached", "queue text clears when the payload has none");
assert.strictEqual(view.cold.textContent, "Cold start");
assert.strictEqual(view.elapsed.textContent, "Elapsed 3 s");
assert.strictEqual(view.nodeeta.textContent, "", "no sampler line without current_node_eta");
assert(view.nodeeta.style.display === "none" || view.nodeeta.style.display === "", "empty sampler line stays out of the layout");
emit("workflow.eta", { state: "running", remaining: 65, elapsed: 3, confidence: "estimated", fraction: .4,
    current_node_eta: { node: "6", class: "KSampler", value: 12, max: 20, step: 0.5, remaining: 4, pending: 3 } });
assert.strictEqual(view.nodeeta.textContent, "Current: KSampler (#6) · 12/20 · ≈ 4 s · waiting 3 s", "sampler line with wait time: " + view.nodeeta.textContent);
assert.strictEqual(view.nodeeta.style.display, "");
emit("workflow.eta", { state: "running", remaining: 65, finish_ts: Date.now() / 1000 + 65, elapsed: 3,
    confidence: "learned", tiers: { "node-exact": 2 }, fraction: .4, nodes_done: 2, nodes_total: 8, nodes_cached: 1, cold: true });
assert.strictEqual(view.nodeeta.textContent, "", "sampler line clears when the payload has none");
assert(view.finish.textContent.startsWith("Finish ≈ "), "finish line: " + view.finish.textContent);
assert.strictEqual(view.confidenceText.textContent, "😄 Learned from history");
assert.strictEqual(view.fill.style.width, "40%");
assert.strictEqual(view.fill.style.background, "#1a9e4b");
assert.strictEqual(view.root.style.background, vm.runInContext("WORKFLOW_ETA_THEMES.ocean.bg", sandbox));
// Lower bound: known subtotal + provisional range wording (browser panel logic)
emit("workflow.eta", { state: "running", remaining: 150, low: 100, high: 200, lower_bound: true, elapsed: 5, fraction: .1, confidence: "lower-bound" });
assert.strictEqual(view.main.textContent, "≥ 1m 40s … 3m 20s", "lower-bound range: " + view.main.textContent);
assert.strictEqual(view.label.textContent, "Known-time subtotal · missing work excluded");
assert.strictEqual(view.confidenceText.textContent, "😞 Partial estimate · incomplete history");
assert.strictEqual(view.fill.style.background, "#e5484d");
assert.strictEqual(view.fill.style.width, "10%");
// The tracker's timing caveat reaches the widget while running
emit("workflow.eta", { state: "running", remaining: 60, elapsed: 241, confidence: "estimated", fraction: .5,
    eta_detail: { provisional_remaining: 60, timing_message: "Sampling: provisional speed (1–2 intervals)", unpriced_nodes: [], provisional_notes: [] } });
assert.strictEqual(view.message.textContent, "Sampling: provisional speed (1–2 intervals)");
// Themes: paper swaps to the darker confidence palette used by the browser panel
vueTestNode.setWorkflowETATheme("paper");
assert.strictEqual(view.root.style.background, vm.runInContext("WORKFLOW_ETA_THEMES.paper.bg", sandbox));
emit("workflow.eta", { state: "running", remaining: 150, low: 100, high: 200, lower_bound: true, elapsed: 5, fraction: .1, confidence: "lower-bound" });
assert.strictEqual(view.fill.style.background, "#c62828", "paper theme uses the browser-panel confidence palette");
vueTestNode.setWorkflowETATheme("ocean");
// Disconnected state reaches the widget
emit("reconnecting");
assert.strictEqual(view.state.textContent, "Disconnected");
assert.strictEqual(view.main.textContent, "—");
emit("workflow.eta", { state: "idle" });
assert.strictEqual(view.state.textContent, "Ready");
// Context menu: panel access in both modes; the canvas-only detailed-data toggle is hidden under Nodes 2.0
const vueMenu = []; vueTestNode.getExtraMenuOptions(null, vueMenu);
assert(vueMenu.some(i => i.content === "Open ETA panel"), "panel item in Nodes 2.0 menu");
assert(!vueMenu.some(i => /detailed data/i.test(i.content)), "canvas-only toggle hidden under Nodes 2.0");
openedWindows.length = 0;
vueMenu.find(i => i.content === "Open ETA panel").callback();
assert(openedWindows.length === 1 && openedWindows[0][0] === "/workflow/eta/panel", "menu opens the browser panel");
// Switching back to classic destroys the widget (no stale overlay, no classic-mode resize side effects)
sandbox.LiteGraph.vueNodesMode = false;
const removedWidget = vueWidget;
emit("workflow.eta", { state: "idle" });
assert(!(vueTestNode.widgets || []).includes(removedWidget), "widget destroyed on switch back to classic");
assert(removedWidget.hidden === true && removedWidget.removed === true, "widget unregistered from the store");
assert(vueTestNode._workflowDOMWidget === null);
const classicMenu = []; vueTestNode.getExtraMenuOptions(null, classicMenu);
assert(classicMenu.some(i => /detailed data/i.test(i.content)), "detailed-data toggle returns in classic mode");
// Removal cleans the widget up
vueTestNode.onRemoved();
sandbox.LiteGraph.vueNodesMode = true;
const vueRemovable = new NodeType(); vueRemovable.onNodeCreated(); vueRemovable.onAdded();
assert((vueRemovable.widgets || []).some(w => w.name === "workflow_eta"), "widget exists before removal");
vueRemovable.onRemoved();
assert(!(vueRemovable.widgets || []).some(w => w.name === "workflow_eta") && vueRemovable._workflowDOMWidget === null, "widget removed with the node");
// A frontend without addDOMWidget (older versions) keeps working: creation is skipped, nothing throws
const oldFrontendNode = new NodeType(); oldFrontendNode.addDOMWidget = undefined; oldFrontendNode.onNodeCreated();
oldFrontendNode.onAdded();
emit("workflow.eta", { state: "idle" });
assert(!(oldFrontendNode.widgets || []).some(w => w.name === "workflow_eta"), "no widget without the API, no crash");
sandbox.LiteGraph.vueNodesMode = false;
oldFrontendNode.onRemoved();
console.log("PASS: Nodes 2.0 compatibility — compact DOM widget (values, confidence palette, paper theme, disconnected, caveat), menu panel access, mode-switch create/destroy, old-frontend containment");

// A reconnect mid-run keeps the run on screen; it is only dropped if status stays unreachable.
(async () => {
    const settle = () => new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setTimeout(resolve, 300));  // let earlier async cases finish emitting
    const running = { state: "running", prompt_id: "r", remaining: 65, elapsed: 3, confidence: "estimated",
        fraction: .05, nodes_done: 2, nodes_total: 8, node: "6", node_class: "KSampler" };
    const reconnectNode = new NodeType(); reconnectNode.onNodeCreated(); reconnectNode.onAdded();
    const drawn = () => { labels.length = 0; reconnectNode.onDrawForeground(ctx); return labels.join("|"); };
    const originalFetch = api.fetchApi;
    sandbox.setTimeout = callback => setImmediate(callback);
    for (const [fetch, expected] of [
        [async () => ({ ok: true, json: async () => running }), "Current: KSampler (#6)"],
        [async () => { throw new Error("offline"); }, "Ready"],
    ]) {
        emit("workflow.eta", running);
        emit("reconnecting");
        api.fetchApi = fetch;
        emit("reconnected");
        assert(drawn().includes("Current: KSampler (#6)"), "no flash to Ready on reconnect: " + drawn());
        for (let i = 0; i < 12; i++) await settle();
        assert(drawn().includes(expected), expected + " after resync: " + drawn());
    }
    api.fetchApi = originalFetch;
    reconnectNode.onRemoved();
    console.log("PASS: reconnect keeps the running display until status answers");
})().catch(error => { console.error(error); process.exit(1); });
