(() => {
  "use strict";
  const DATA_URL = "./data/snapshot.json";
  const STORAGE_KEY = "princeRupertMarineWatch.personalRisk.v1";
  const REFRESH_MS = 60000;
  let vessels = [];
  let snapshot = null;
  let riskStore = readRiskStore();
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const first = (...values) => values.find(v => v !== undefined && v !== null && String(v).trim() !== "");
  function readRiskStore(){ try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}") || {}; } catch { return {}; } }
  function saveRiskStore(){ try { localStorage.setItem(STORAGE_KEY, JSON.stringify(riskStore)); } catch(e) { alert("This browser could not save your ratings. Check browser storage settings."); } }
  function vesselKey(v){
    const imo = first(v.imo,v.IMO,v.imo_number,v.imoNumber);
    const mmsi = first(v.mmsi,v.MMSI);
    const name = first(v.name,v.vessel_name,v.ship_name,"Unknown vessel");
    return imo ? "imo:"+String(imo).replace(/\D/g,"") : mmsi ? "mmsi:"+String(mmsi).replace(/\D/g,"") : "name:"+String(name).trim().toLowerCase();
  }
  function getName(v){return first(v.name,v.vessel_name,v.ship_name,v.vessel,v.title,"Unknown vessel");}
  function getStatus(v){
    const raw = String(first(v.status,v.movement_status,v.state,v.category,"unknown")).toLowerCase().replace(/[_-]+/g," ");
    if(/depart|sailed|outbound|left port/.test(raw)) return "departed";
    if(/anchor|anchorage|at anchor/.test(raw)) return "anchored";
    if(/inbound|approach|arriv|expected|en route|incoming/.test(raw)) return "inbound";
    if(/port|berth|dock|alongside|in dock|in port/.test(raw)) return "in port";
    return raw;
  }
  function uniqueVessels(input){
    const map = new Map();
    for(const v of input){
      if(!v || typeof v !== "object") continue;
      const key = vesselKey(v);
      if(!map.has(key)) map.set(key,v);
      else {
        const old = map.get(key);
        // Prefer the entry with more populated fields; retain a single row per vessel.
        const score = x => Object.values(x).filter(y=>y!==null && y!==undefined && y!=="").length;
        if(score(v)>score(old)) map.set(key,v);
      }
    }
    return [...map.values()];
  }
  function extractVessels(data){
    const candidates = Array.isArray(data) ? data :
      [data?.vessels,data?.ships,data?.schedule,data?.arrivals,data?.departures,data?.data?.vessels,data?.data?.ships].find(Array.isArray);
    return uniqueVessels(candidates || []);
  }
  function counts(){
    const c={"in port":0,inbound:0,anchored:0,departed:0};
    for(const v of vessels){const s=getStatus(v);if(s in c)c[s]++;}
    return c;
  }
  function renderKpis(){
    const c=counts();
    $("count-port").textContent=c["in port"];
    $("count-inbound").textContent=c.inbound;
    $("count-anchored").textContent=c.anchored;
    $("count-departed").textContent=c.departed;
    $("count-total").textContent=vessels.length;
  }
  function vesselRows(list){
    if(!list.length)return '<tr><td colspan="6" class="empty">No vessels match this search.</td></tr>';
    return list.map(v=>`<tr><td><strong>${esc(getName(v))}</strong></td><td><span class="status">${esc(getStatus(v))}</span></td><td>${esc(first(v.berth,v.location,v.anchorage,v.port_location,"â€”"))}</td><td>${esc(first(v.origin,v.last_port,v.from,"â€”"))}</td><td>${esc(first(v.arrival,v.eta,v.arrival_time,"â€”"))}</td><td>${esc(first(v.departure,v.etd,v.departure_time,"â€”"))}</td></tr>`).join("");
  }
  function renderSchedule(){
    const q=$("search").value.trim().toLowerCase();
    $("vessel-rows").innerHTML=vesselRows(vessels.filter(v=>JSON.stringify(v).toLowerCase().includes(q)));
  }
  function renderRisk(){
    const q=$("risk-search").value.trim().toLowerCase();
    const visible=vessels.filter(v=>JSON.stringify(v).toLowerCase().includes(q));
    let totals={high:0,medium:0,low:0,unrated:0};
    for(const v of vessels){const r=riskStore[vesselKey(v)]?.rating;if(r in totals)totals[r]++;else totals.unrated++;}
    $("risk-high").textContent=totals.high;$("risk-medium").textContent=totals.medium;$("risk-low").textContent=totals.low;$("risk-unrated").textContent=totals.unrated;
    $("risk-rows").innerHTML=visible.length?visible.map(v=>{
      const key=vesselKey(v), saved=riskStore[key]||{}, id=esc(key);
      const ident=first(v.imo,v.IMO,v.imo_number,v.mmsi,v.MMSI,"â€”");
      return `<tr><td><strong>${esc(getName(v))}</strong></td><td>${esc(ident)}</td><td>${esc(getStatus(v))}</td><td><select class="rating" data-risk="${id}" aria-label="Personal rating for ${esc(getName(v))}"><option value="">Not rated</option><option value="high" ${saved.rating==="high"?"selected":""}>ðŸ”´ High</option><option value="medium" ${saved.rating==="medium"?"selected":""}>ðŸŸ¡ Medium</option><option value="low" ${saved.rating==="low"?"selected":""}>ðŸŸ¢ Low</option></select></td><td><input class="note-input" data-note="${id}" maxlength="300" placeholder="Personal noteâ€¦" value="${esc(saved.note||"")}"></td></tr>`;
    }).join(""):'<tr><td colspan="5" class="empty">No vessels match this search.</td></tr>';
    $("risk-rows").querySelectorAll("[data-risk]").forEach(el=>el.addEventListener("change",()=>{const k=el.dataset.risk;riskStore[k]=riskStore[k]||{};riskStore[k].rating=el.value;saveRiskStore();renderRiskCountsOnly();}));
    $("risk-rows").querySelectorAll("[data-note]").forEach(el=>el.addEventListener("change",()=>{const k=el.dataset.note;riskStore[k]=riskStore[k]||{};riskStore[k].note=el.value;saveRiskStore();}));
  }
  function renderRiskCountsOnly(){
    const c={high:0,medium:0,low:0,unrated:0};
    for(const v of vessels){const r=riskStore[vesselKey(v)]?.rating;if(r in c)c[r]++;else c.unrated++;}
    $("risk-high").textContent=c.high;$("risk-medium").textContent=c.medium;$("risk-low").textContent=c.low;$("risk-unrated").textContent=c.unrated;
  }
  function renderBriefing(){
    const c=counts(), updated=first(snapshot?.generated_at,snapshot?.updated_at,snapshot?.timestamp,snapshot?.last_updated);
    $("brief-summary").textContent=`The current snapshot lists ${vessels.length} unique vessels: ${c["in port"]} in port, ${c.inbound} inbound, ${c.anchored} anchored and ${c.departed} departed.`;
    $("brief-observations").textContent=updated?`Snapshot timestamp: ${updated}`:"Snapshot timestamp was not supplied in the data.";
  }
  function renderHealth(){
    const updated=first(snapshot?.generated_at,snapshot?.updated_at,snapshot?.timestamp,snapshot?.last_updated);
    $("health").textContent="Snapshot loaded";
    $("updated").textContent=updated?`Source timestamp: ${updated}`:`Last checked: ${new Date().toLocaleString()}`;
    $("source-health").textContent=`Loaded ${vessels.length} unique vessel records from ${DATA_URL}. Browser checked at ${new Date().toLocaleString()}.`;
  }
  function render(){renderKpis();renderSchedule();renderRisk();renderBriefing();renderHealth();}
  async function load(){
    $("health").textContent="Refreshingâ€¦";
    try{
      const response=await fetch(DATA_URL+"?t="+Date.now(),{cache:"no-store"});
      if(!response.ok)throw new Error("HTTP "+response.status);
      snapshot=await response.json();vessels=extractVessels(snapshot);
      render();
    }catch(e){
      $("health").textContent="Data unavailable";
      $("source-health").textContent=`Could not load ${DATA_URL}: ${e.message}. Check that data/snapshot.json exists and is valid JSON.`;
      if(!vessels.length)$("vessel-rows").innerHTML='<tr><td colspan="6" class="empty">Unable to load snapshot.json.</td></tr>';
    }
  }
  function csvCell(v){return '"'+String(v??"").replace(/"/g,'""')+'"';}
  function downloadCsv(name,rows){
    const csv=rows.map(r=>r.map(csvCell).join(",")).join("\r\n");
    const blob=new Blob(["\ufeff"+csv],{type:"text/csv;charset=utf-8"});
    const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=name;a.click();URL.revokeObjectURL(url);
  }
  function exportRisk(){
    const rows=[["Vessel","IMO","MMSI","Status","Personal rating","Personal note"]];
    vessels.forEach(v=>{const r=riskStore[vesselKey(v)]||{};rows.push([getName(v),first(v.imo,v.IMO,v.imo_number,""),first(v.mmsi,v.MMSI,""),getStatus(v),r.rating||"Not rated",r.note||""]);});
    downloadCsv("prince-rupert-personal-risk-register.csv",rows);
  }
  function switchTab(name){
    document.querySelectorAll(".tab").forEach(b=>b.classList.toggle("active",b.dataset.tab===name));
    document.querySelectorAll(".view").forEach(v=>v.classList.toggle("active",v.id===name));
  }
  document.querySelectorAll(".tab").forEach(b=>b.addEventListener("click",()=>switchTab(b.dataset.tab)));
  $("reload").addEventListener("click",load);$("search").addEventListener("input",renderSchedule);$("risk-search").addEventListener("input",renderRisk);
  $("export-risk").addEventListener("click",exportRisk);
  $("copy-brief").addEventListener("click",()=>navigator.clipboard?.writeText($("brief-summary").textContent).then(()=>alert("Briefing copied."),()=>alert("Copy was not available in this browser.")));
  $("print-brief").addEventListener("click",()=>window.print());
  load();setInterval(load,REFRESH_MS);
})();
