/* =========================
   Helpers
========================= */
const $ = (id) => document.getElementById(id);
const $$ = (sel, el=document) => Array.from(el.querySelectorAll(sel));
const nowISO = () => new Date().toISOString();
const clamp = (n,a,b) => Math.max(a, Math.min(b, n));

function toast(msg){
  $("toastMsg").textContent = msg;
  const t = bootstrap.Toast.getOrCreateInstance($("appToast"), { delay: 2200 });
  t.show();
}

function base64UrlEncode(str){
  const b64 = btoa(unescape(encodeURIComponent(str)));
  return b64.replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
function base64UrlDecode(str){
  str = str.replace(/-/g,'+').replace(/_/g,'/');
  const pad = str.length % 4 ? '='.repeat(4 - (str.length % 4)) : '';
  return decodeURIComponent(escape(atob(str + pad)));
}
function uid(){
  return Math.random().toString(36).slice(2, 10) + "-" + Math.random().toString(36).slice(2, 10);
}
function safeFileName(name){
  return String(name || "backup")
    .trim()
    .replace(/[\\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, "_")
    .slice(0, 60) || "backup";
}
function todayYYYYMMDD(){
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth()+1).padStart(2,"0");
  const da = String(d.getDate()).padStart(2,"0");
  return `${y}-${m}-${da}`;
}
function downloadTextFile(filename, text){
  const blob = new Blob([text], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(()=>URL.revokeObjectURL(url), 500);
}

/* =========================
   Data
========================= */
const STORAGE_KEY = "figu_counter_bs_v1";

let state = { v: 1, albums: [], activeId: null };
let isReadOnly = false;
let readOnlyAlbum = null;
let currentFilter = "all";

let gridRenderedForAlbumId = null;
let gridNodes = [];

function loadLocal(){
  try{
    const raw = localStorage.getItem(STORAGE_KEY);
    if(!raw) return false;
    const parsed = JSON.parse(raw);
    if(!parsed || !parsed.albums) return false;
    state = parsed;
    return true;
  }catch{
    return false;
  }
}
function saveLocal(){
  if(isReadOnly) return;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function ensureDefaults(){
  if(state.albums.length === 0){
    const a = { id: uid(), name: "Mi Álbum", total: 100, have: [], dup: [], history: [] };
    state.albums.push(a);
    state.activeId = a.id;
    saveLocal();
  }
  if(!state.activeId && state.albums[0]) state.activeId = state.albums[0].id;
}
function getActiveAlbum(){
  if(isReadOnly) return readOnlyAlbum;
  return state.albums.find(a => a.id === state.activeId) || state.albums[0];
}
function setActiveAlbum(id){
  if(isReadOnly) return;
  state.activeId = id;
  saveLocal();
  refreshAll(true);
}

function normalizeSets(album){
  const t = Math.max(0, parseInt(album.total||0,10));
  album.total = t;

  const clean = (arr) => {
    const set = new Set();
    for(const n of (arr||[])){
      const x = parseInt(n,10);
      if(Number.isFinite(x) && x>=1 && x<=t) set.add(x);
    }
    return Array.from(set).sort((a,b)=>a-b);
  };

  album.have = clean(album.have);
  album.dup  = clean(album.dup);

  // dup implies have
  const haveSet = new Set(album.have);
  for(const n of album.dup){
    haveSet.add(n);
  }
  album.have = Array.from(haveSet).sort((a,b)=>a-b);
}
function addHistory(album, msg){
  album.history = album.history || [];
  album.history.unshift({ t: nowISO(), msg });
  album.history = album.history.slice(0, 25);
}

/* =========================
   Share (read-only)
========================= */
function parseShare(){
  const params = new URLSearchParams(location.search);
  const s = params.get("share");
  if(!s) return false;

  try{
    const json = base64UrlDecode(s);
    const obj = JSON.parse(json);
    const alb = obj.album ? obj.album : obj;

    readOnlyAlbum = {
      id: "shared",
      name: String(alb.name).slice(0,60),
      total: parseInt(alb.total,10) || 0,
      have: Array.isArray(alb.have) ? alb.have : [],
      dup: Array.isArray(alb.dup) ? alb.dup : [],
      history: Array.isArray(alb.history) ? alb.history : []
    };
    normalizeSets(readOnlyAlbum);
    isReadOnly = true;

    $("roBanner").classList.remove("d-none");

    // Disable write actions
    ["btnNewAlbum","btnEditAlbum","btnDeleteAlbum","btnClearDup","btnResetHave","btnExport","btnImport"].forEach(id=>{
      const el = $(id);
      if(el) el.disabled = true;
    });
    ["mExport","mImport","mNew"].forEach(id=>{
      const el = $(id);
      if(el) el.disabled = true;
    });

    return true;
  }catch{
    toast("Link de compartir inválido");
    return false;
  }
}

function buildShareLink(){
  const album = getActiveAlbum();
  normalizeSets(album);

  const payload = {
    album: {
      name: album.name,
      total: album.total,
      have: album.have,
      dup: album.dup,
      history: album.history?.slice(0,10) || []
    }
  };
  const encoded = base64UrlEncode(JSON.stringify(payload));
  const url = new URL(location.href);
  url.search = "";
  url.searchParams.set("share", encoded);
  return url.toString();
}

/* =========================
   Export / Import (replace all)
========================= */
function validateImportedState(obj){
  if(!obj || typeof obj !== "object") throw new Error("JSON inválido.");
  if(!Array.isArray(obj.albums)) throw new Error("JSON inválido: falta 'albums'.");

  const out = { v: 1, albums: [], activeId: null };

  for(const a of obj.albums){
    if(!a || typeof a !== "object") continue;
    const name = String(a.name || "").trim();
    const total = parseInt(a.total, 10);

    if(!name || !Number.isFinite(total) || total < 1 || total > 5000) continue;

    const alb = {
      id: String(a.id || uid()),
      name,
      total,
      have: Array.isArray(a.have) ? a.have : [],
      dup: Array.isArray(a.dup) ? a.dup : [],
      history: Array.isArray(a.history) ? a.history : []
    };
    normalizeSets(alb);
    out.albums.push(alb);
  }

  if(out.albums.length === 0) throw new Error("El respaldo no tiene álbumes válidos.");

  const candidate = obj.activeId ? String(obj.activeId) : null;
  out.activeId = out.albums.some(a => a.id === candidate) ? candidate : out.albums[0].id;

  return out;
}

function exportBackup(){
  if(isReadOnly){ toast("En modo público no se exporta."); return; }
  state.albums.forEach(normalizeSets);
  saveLocal();

  const payload = { app: "ContadorDeFiguritas", exportedAt: nowISO(), ...state };
  const active = getActiveAlbum();
  const fname = `figuritas_${safeFileName(active?.name)}_${todayYYYYMMDD()}.json`;
  downloadTextFile(fname, JSON.stringify(payload, null, 2));
  toast("Respaldo exportado ✅");
}

function importBackupFromText(text){
  if(isReadOnly){ toast("En modo público no se importa."); return; }
  let obj;
  try{ obj = JSON.parse(text); }
  catch{ throw new Error("No se pudo leer el JSON."); }

  const candidate = (obj && obj.albums) ? obj : (obj && obj.state && obj.state.albums ? obj.state : obj);
  const newState = validateImportedState(candidate);

  state = newState;
  saveLocal();

  gridRenderedForAlbumId = null;
  gridNodes = [];

  refreshAll(true);
  toast("Respaldo importado ✅");
}

/* =========================
   Views
========================= */
function showView(which){
  $("viewHome").classList.toggle("d-none", which !== "home");
  $("viewNumbers").classList.toggle("d-none", which !== "numbers");

  $("tabHome").classList.toggle("btn-info", which==="home");
  $("tabHome").classList.toggle("text-dark", which==="home");
  $("tabNums").classList.toggle("btn-info", which==="numbers");
  $("tabNums").classList.toggle("text-dark", which==="numbers");

  if(which==="numbers") renderNumbersGrid(true);
}

function computeStats(album){
  normalizeSets(album);
  const total = album.total;
  const haveCount = album.have.length;
  const dupCount = album.dup.length;
  const missing = Math.max(0, total - haveCount);
  const pct = total ? Math.round((haveCount/total)*100) : 0;
  return { total, haveCount, dupCount, missing, pct };
}

function renderAlbumSelect(){
  const sel = $("albumSelect");
  sel.innerHTML = "";

  if(isReadOnly){
    const opt = document.createElement("option");
    opt.value = "shared";
    opt.textContent = readOnlyAlbum.name;
    sel.appendChild(opt);
    sel.disabled = true;
    return;
  }

  for(const alb of state.albums){
    const opt = document.createElement("option");
    opt.value = alb.id;
    opt.textContent = alb.name;
    if(alb.id === state.activeId) opt.selected = true;
    sel.appendChild(opt);
  }
  sel.disabled = false;
}

function renderDashboard(){
  const album = getActiveAlbum();
  const s = computeStats(album);

  $("statTotal").textContent = s.total;
  $("statHave").textContent = s.haveCount;
  $("statMissing").textContent = s.missing;
  $("statDup").textContent = s.dupCount;

  $("barFill").style.width = s.pct + "%";
  $("pctText").textContent = `${s.pct}% completo`;
  $("numbersSummary").textContent = `Tengo ${s.haveCount}/${s.total} · Repetidas ${s.dupCount}`;

  const hist = album.history || [];
  const box = $("historyBox");
  box.innerHTML = hist.length
    ? hist.slice(0,10).map(h => `• ${h.msg}`).join("<br>")
    : "Aún no hay acciones. Marca figuritas para que aparezca el historial.";
}

/* =========================
   Numbers grid
========================= */
function setFilter(f){
  currentFilter = f;
  $$(".pill").forEach(p => p.classList.toggle("on", p.dataset.filter===f));
  applyFilter();
}

function applyFilter(){
  const album = getActiveAlbum();
  const have = new Set(album.have);
  const dup = new Set(album.dup);
  if(!gridNodes.length) return;

  for(let i=0;i<gridNodes.length;i++){
    const n = i+1;
    const el = gridNodes[i];
    let show = true;

    if(currentFilter === "missing") show = !have.has(n);
    else if(currentFilter === "have") show = have.has(n);
    else if(currentFilter === "dup") show = dup.has(n);

    el.style.display = show ? "" : "none";
  }
}

function updateCellClasses(n){
  const album = getActiveAlbum();
  const el = gridNodes[n-1];
  if(!el) return;
  el.classList.toggle("have", album.have.includes(n));
  el.classList.toggle("dup", album.dup.includes(n));
  if(currentFilter !== "all") applyFilter();
}

function renderNumbersGrid(force=false){
  const album = getActiveAlbum();
  normalizeSets(album);

  const albumKey = isReadOnly ? "shared" : album.id;
  if(!force && gridRenderedForAlbumId === albumKey && gridNodes.length === album.total){
    for(let i=1;i<=album.total;i++) updateCellClasses(i);
    applyFilter();
    return;
  }

  const host = $("numGridInner");
  host.innerHTML = "";
  gridNodes = [];
  gridRenderedForAlbumId = albumKey;

  const total = album.total;
  const haveSet = new Set(album.have);
  const dupSet = new Set(album.dup);

  let i = 1;
  const CHUNK = 180;

  function renderChunk(){
    const frag = document.createDocumentFragment();
    const end = Math.min(total, i + CHUNK - 1);

    for(; i<=end; i++){
      const cell = document.createElement("div");
      cell.className = "cell";
      cell.textContent = i;
      cell.dataset.n = String(i);

      if(haveSet.has(i)) cell.classList.add("have");
      if(dupSet.has(i)) cell.classList.add("dup");

      attachCellHandlers(cell);
      gridNodes.push(cell);
      frag.appendChild(cell);
    }

    host.appendChild(frag);

    if(i <= total){
      requestAnimationFrame(renderChunk);
    }else{
      applyFilter();
      const s = computeStats(album);
      $("numbersSummary").textContent = `Tengo ${s.haveCount}/${s.total} · Repetidas ${s.dupCount}`;
    }
  }

  requestAnimationFrame(renderChunk);
}

function attachCellHandlers(cell){
  if(isReadOnly){ cell.style.cursor = "default"; return; }

  let pressTimer = null;
  let longFired = false;
  const n = () => parseInt(cell.dataset.n, 10);

  const onDown = () => {
    longFired = false;
    pressTimer = setTimeout(() => {
      longFired = true;
      toggleDup(n());
      if(navigator.vibrate) navigator.vibrate(12);
    }, 450);
  };

  const onUp = () => {
    clearTimeout(pressTimer);
    pressTimer = null;
    if(longFired) return;
    toggleHave(n());
  };

  const onCancel = () => {
    clearTimeout(pressTimer);
    pressTimer = null;
  };

  cell.addEventListener("pointerdown", onDown, {passive:true});
  cell.addEventListener("pointerup", onUp, {passive:true});
  cell.addEventListener("pointerleave", onCancel, {passive:true});
  cell.addEventListener("pointercancel", onCancel, {passive:true});
  cell.addEventListener("contextmenu", (e)=>e.preventDefault());
}

function toggleHave(n){
  const album = getActiveAlbum();
  normalizeSets(album);

  const have = new Set(album.have);
  const dup = new Set(album.dup);

  if(have.has(n)){
    have.delete(n);
    dup.delete(n);
    addHistory(album, `➖ Quitaste ${n} (ahora falta)`);
  }else{
    have.add(n);
    addHistory(album, `➕ Marcaste ${n} (tengo)`);
  }

  album.have = Array.from(have).sort((a,b)=>a-b);
  album.dup  = Array.from(dup).sort((a,b)=>a-b);

  saveLocal();
  updateCellClasses(n);
  renderDashboard();
  $("numbersSummary").textContent = `Tengo ${album.have.length}/${album.total} · Repetidas ${album.dup.length}`;
}

function toggleDup(n){
  const album = getActiveAlbum();
  normalizeSets(album);

  const have = new Set(album.have);
  const dup = new Set(album.dup);

  if(dup.has(n)){
    dup.delete(n);
    addHistory(album, `🟨 Quitaste repetida en ${n}`);
  }else{
    dup.add(n);
    have.add(n);
    addHistory(album, `🟨 Marcaste repetida en ${n} (y cuenta como tengo)`);
  }

  album.have = Array.from(have).sort((a,b)=>a-b);
  album.dup  = Array.from(dup).sort((a,b)=>a-b);

  saveLocal();
  updateCellClasses(n);
  renderDashboard();
  $("numbersSummary").textContent = `Tengo ${album.have.length}/${album.total} · Repetidas ${album.dup.length}`;
}

function jumpToNumber(){
  const album = getActiveAlbum();
  const raw = ($("jumpInput").value || "").trim();
  const n = clamp(parseInt(raw,10)||0, 1, album.total);
  if(!n){ toast("Número inválido"); return; }

  const el = gridNodes[n-1];
  if(!el){ toast("Aún cargando…"); return; }

  el.scrollIntoView({behavior:"smooth", block:"center", inline:"center"});
  $("jumpInput").blur();
}

/* =========================
   Album actions
========================= */
let modalMode = "new";
let albumModal;

function openAlbumModal(mode){
  if(isReadOnly) return;
  modalMode = mode;
  const album = getActiveAlbum();

  $("modalTitle").textContent = mode === "new" ? "Nuevo álbum" : "Editar álbum";
  $("albumName").value = mode === "new" ? "" : album.name;
  $("albumTotal").value = mode === "new" ? "" : String(album.total);

  albumModal.show();
  setTimeout(()=> $("albumName").focus(), 150);
}

function saveAlbumModal(){
  if(isReadOnly) return;

  const name = ($("albumName").value || "").trim();
  const total = parseInt(($("albumTotal").value || "").trim(), 10);

  if(!name){ toast("Pon un nombre al álbum"); $("albumName").focus(); return; }
  if(!Number.isFinite(total) || total < 1 || total > 5000){ toast("Total inválido (1 a 5000)"); $("albumTotal").focus(); return; }

  if(modalMode === "new"){
    const alb = { id: uid(), name, total, have: [], dup: [], history: [] };
    normalizeSets(alb);
    state.albums.unshift(alb);
    state.activeId = alb.id;
    saveLocal();
    toast("Álbum creado");
  }else{
    const alb = getActiveAlbum();
    alb.name = name;
    alb.total = total;
    normalizeSets(alb);
    addHistory(alb, `✏️ Editaste el álbum (${name}, total ${total})`);
    saveLocal();
    toast("Álbum actualizado");
  }

  albumModal.hide();
  refreshAll(true);
}

function deleteAlbum(){
  if(isReadOnly) return;
  if(state.albums.length <= 1){ toast("Debe quedar al menos 1 álbum"); return; }
  const album = getActiveAlbum();
  if(!confirm(`¿Eliminar "${album.name}"? Se perderán sus datos.`)) return;

  state.albums = state.albums.filter(a => a.id !== album.id);
  state.activeId = state.albums[0]?.id || null;
  saveLocal();
  toast("Álbum eliminado");
  refreshAll(true);
}

function resetHave(){
  if(isReadOnly) return;
  const album = getActiveAlbum();
  if(!confirm("¿Resetear el álbum? (Borra 'tengo' y 'repetidas')")) return;

  album.have = [];
  album.dup = [];
  addHistory(album, "↩️ Reseteaste el álbum (todo vuelve a faltar)");
  saveLocal();
  toast("Reseteado");
  refreshAll(true);
}

function clearDup(){
  if(isReadOnly) return;
  const album = getActiveAlbum();
  album.dup = [];
  addHistory(album, "🧹 Limpiaste repetidas");
  saveLocal();
  toast("Repetidas limpiadas");
  refreshAll();
}

function clearHistory(){
  if(isReadOnly) return;
  const album = getActiveAlbum();
  album.history = [];
  saveLocal();
  toast("Historial limpiado");
  renderDashboard();
}

/* =========================
   Wire
========================= */
function refreshAll(forceGrid=false){
  renderAlbumSelect();
  renderDashboard();
  if(!$("viewNumbers").classList.contains("d-none")){
    renderNumbersGrid(forceGrid);
  }else{
    if(forceGrid) gridRenderedForAlbumId = null;
  }
}

function wire(){
  // Tabs
  $("tabHome").addEventListener("click", ()=>showView("home"));
  $("tabNums").addEventListener("click", ()=>showView("numbers"));

  $("btnNumbers").addEventListener("click", ()=>showView("numbers"));
  $("btnBack").addEventListener("click", ()=>showView("home"));

  // Album select
  $("albumSelect").addEventListener("change", (e)=>setActiveAlbum(e.target.value));

  // Desktop actions
  $("btnNewAlbum").addEventListener("click", ()=>openAlbumModal("new"));
  $("btnEditAlbum").addEventListener("click", ()=>openAlbumModal("edit"));
  $("btnSaveModal").addEventListener("click", saveAlbumModal);

  $("btnDeleteAlbum").addEventListener("click", deleteAlbum);
  $("btnResetHave").addEventListener("click", resetHave);
  $("btnClearDup").addEventListener("click", clearDup);
  $("btnClearHistory").addEventListener("click", clearHistory);

  $("btnJump").addEventListener("click", jumpToNumber);
  $("jumpInput").addEventListener("keydown", (e)=>{ if(e.key==="Enter") jumpToNumber(); });

  $$(".pill").forEach(p => p.addEventListener("click", ()=>setFilter(p.dataset.filter)));

  $("btnShare").addEventListener("click", async ()=>{
    if(isReadOnly){ toast("Este link ya es público (solo lectura)"); return; }
    const link = buildShareLink();
    try{ await navigator.clipboard.writeText(link); toast("Link copiado ✅"); }
    catch{ prompt("Copia este link:", link); }
  });

  $("btnExport").addEventListener("click", exportBackup);
  $("btnImport").addEventListener("click", ()=>{
    if(isReadOnly){ toast("En modo público no se importa."); return; }
    if(!confirm("Importar reemplazará TODO (álbumes y progreso). ¿Continuar?")) return;
    $("fileImport").value = "";
    $("fileImport").click();
  });

  $("fileImport").addEventListener("change", async (e)=>{
    const file = e.target.files && e.target.files[0];
    if(!file) return;
    try{
      const text = await file.text();
      importBackupFromText(text);
    }catch(err){
      toast(err?.message || "Error al importar.");
    }
  });

  // Mobile offcanvas actions -> trigger desktop ones
  const off = bootstrap.Offcanvas.getOrCreateInstance(document.querySelector("#actionsOffcanvas"));

  $("mShare").addEventListener("click", ()=>{ off.hide(); $("btnShare").click(); });
  $("mExport").addEventListener("click", ()=>{ off.hide(); $("btnExport").click(); });
  $("mImport").addEventListener("click", ()=>{ off.hide(); $("btnImport").click(); });
  $("mNew").addEventListener("click", ()=>{ off.hide(); $("btnNewAlbum").click(); });

  if(isReadOnly){
    ["mExport","mImport","mNew"].forEach(id => $(id).disabled = true);
  }
}

/* =========================
   Boot
========================= */
(function boot(){
  // init modal
  albumModal = new bootstrap.Modal(document.querySelector("#albumModal"), { backdrop: "static" });

  parseShare();

  if(!isReadOnly){
    loadLocal();
    ensureDefaults();
    state.albums.forEach(normalizeSets);
    saveLocal();
  }

  // init tab styles
  $("tabHome").classList.add("btn-info","text-dark");

  wire();
  renderAlbumSelect();
  renderDashboard();
  setFilter("all");
})();
