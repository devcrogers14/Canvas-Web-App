/* Local study tools. No third-party scripts or network calls. */
function greeting(name, hour = new Date().getHours()) {
  const who = name ? ", " + name : "";
  if (hour >= 23 || hour < 5) return "Staying up late" + who + "? Let's keep it short.";
  return (hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening") + who + "!";
}

function clockMinutes(time) {
  const m = String(time || "").trim().match(/^(\d{1,2})(?::(\d\d))?\s*(am|pm)?$/i);
  if (!m || +m[1] > 23 || +m[2] > 59) return null;
  return (m[3] ? +m[1] % 12 + (/pm/i.test(m[3]) ? 12 : 0) : +m[1]) * 60 + Number(m[2] || 0);
}

function freeBlocks(now, meetings, budget) {
  const minute = now.getHours() * 60 + now.getMinutes();
  let cursor = Math.ceil(minute / 5) * 5;
  const end = minute >= 1380 ? 1440 : 1380;
  const ranges = meetings.map(m => {
    const start = clockMinutes(m.start_time);
    return [start, clockMinutes(m.end_time) ?? start + 60];
  }).filter(([a,b]) => a != null && b > a).sort((a,b) => a[0]-b[0]);
  const blocks = [];
  for (const [a,b] of [...ranges,[end,end]]) {
    const size = Math.min(budget, Math.min(a,end) - cursor);
    if (size >= 10) {
      blocks.push([cursor,cursor+size]);
      budget -= size;
    }
    cursor = Math.max(cursor,b);
  }
  return blocks;
}

function deadlines(now = Date.now()) {
  const list = [];
  const courses = state.grades?.courses || [];
  const seen = new Set();
  function add(item, date, kind) {
    const due = Date.parse(date);
    if (state.hiddenCourseIds.has(String(item.course_id)) || !Number.isFinite(due) || item.completed || item.excused || item.submitted ||
        locallyDone(item) || state.ignoredUpNextIds.has(item.id) || state.dismissedModuleIds.has(item.id)) return;
    const hours = (due - now) / 3600000;
    const exam = hours>0 && /\b(exams?|midterms?|finals?|tests?)\b(?!\s+(project|paper|feedback|playtest|essay|presentation))/i.test(item.title);
    if (hours < 0 && (kind !== "Coursework" || hours < -168 || (item.lock_at && Date.parse(item.lock_at) < now))) return;
    const key = [item.course_id, item.title, due].join("|");
    if (seen.has(key)) return;
    seen.add(key);
    const course = courses.find(c => c.course_id === item.course_id);
    const syl = state.syllabi?.[item.course_id];
    const weights = syl?.canvas_weights?.length ? syl.canvas_weights : syl?.weights || [];
    const group = weights.find(w => {
      const tag = String(w.category || "").toLowerCase().replace(/s$/, "");
      return tag.length > 2 && (item.title + " " + item.item_type).toLowerCase().includes(tag);
    });
    const weight = Number(group?.weight_pct) || 0;
    const grade = course?.current_score;
    const minutes = exam ? 90 : /project|essay|paper/i.test(item.title) ? 75 :
      kind !== "Coursework" ? 45 : /quiz|discussion/i.test(item.title) ? 20 : 40;
    const priority = (hours < 0 ? 60 : 120 / (1 + hours / 18)) + (exam ? 24 : 0) +
      weight / 3 + (grade == null ? 0 : Math.max(0, 90 - grade) / 2) + (item.priority === "High" ? 10 : 0);
    list.push({item, kind, due, hours, minutes, priority, weight, grade, exam});
  }
  for (const a of state.assignments?.items || []) add(a,a.due_at || a.due_local,"Coursework");
  for (const e of state.external?.items || []) add(e,e.deadline_iso && e.deadline_iso+"T23:59:00",e.category || "Opportunity");
  for (const e of state.calendar?.events || []) {
    if (e.type === "event" && /\b(exams?|midterms?|finals?|tests?)\b(?!\s+(project|paper|feedback|playtest|essay|presentation))/i.test(e.title)) add(e,e.start_at || e.date+"T00:00:00","Exam");
  }
  return list.sort((a,b) => b.priority-a.priority || a.due-b.due);
}

function showRecord(item, kind) {
  const url = item.html_url || item.url || item.external_url || "";
  openDetailDrawer({...item, title:item.title || item.name || kind, item_type:item.item_type || kind,
    course_code:item.course_code || kind, due_display:item.due_display || item.start_display || item.deadline || item.date,
    description_text:item.description_text || item.notes || item.next_action || item.course_name || kind,
    html_url:/^https?:\/\//i.test(url) ? url : null});
}

function renderPlan() {
  const panel = $("#studyPlan");
  if (!panel) return;
  const now = new Date(), today = fmtDateYMD(now);
  const meetings = [...buildSyllabusScheduleEvents(today,today,true),
    ...(state.calendar?.events || []).filter(e=>e.date===today && !e.all_day && e.type==="event")];
  const budget = Number(localStorage.getItem("groveBudget")) || 90;
  const blocks = freeBlocks(now,meetings,budget);
  const tasks = deadlines(now.getTime());
  const time = n => new Date(2000,0,1,0,n).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"});
  const rows = [];
  let used = 0, urgentMinutes=0;
  for (const [i,t] of tasks.entries()) {
    const block = blocks.find(([a,b])=>b-a>=10);
    if (!block || rows.length===4) break;
    if (t.hours>0 && t.due < now.getTime()+(block[0]-now.getHours()*60-now.getMinutes())*60000) continue;
    const start = block[0], size = Math.min(t.minutes,block[1]-start);
    block[0] += size;
    used += size;
    if (t.hours<=24) urgentMinutes+=size;
    const reason = [t.item.course_code || t.kind,t.hours<0?"Overdue":new Date(t.due).toLocaleString([], {month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}),
      t.weight ? t.weight+"% category" : "", t.grade!=null ? t.grade+"% in class":""].filter(Boolean).join(" · ");
    rows.push(`<button class="planRow" data-task="${i}"><b>${time(start)} – ${time(start+size)}</b><span>${t.exam?"Review for ":""}${esc(t.item.title)}<small>${esc(reason)}</small></span><strong>${size} min</strong></button>`);
  }
  const urgent = tasks.filter(t=>t.hours<=24);
  const short = urgent.reduce((n,t)=>n+t.minutes,0)>urgentMinutes && urgent.length;
  panel.innerHTML = `<div class="planHead"><img src="${esc(document.querySelector(".brand-mark img").src)}" alt="Neo"><div><strong>Neo’s study plan</strong>
    <small>${tasks.length ? rows.length ? used+" min planned around today's classes" : "No open block left today. Take a breather." : "You're caught up on dated work."}</small></div>
    <select id="studyBudget" aria-label="Available study minutes">${[15,30,45,60,90,120,180,240].map(n=>`<option value="${n}" ${budget===n?"selected":""}>${n} min</option>`).join("")}</select></div>
    ${rows.join("")}${short ? '<small class="planWarning">Work due within 24 hours may need more time. Check your deadlines.</small>':""}
    <div class="planFooter"><small>Estimates based on deadlines, grades and available schedule data.</small></div>`;
  $("#studyBudget").onchange = e => { localStorage.setItem("groveBudget",e.target.value); renderPlan(); };

  panel.querySelectorAll("[data-task]").forEach(b=>b.onclick=()=>{
    const t=tasks[b.dataset.task]; showRecord(t.item,t.kind);
  });
}

function installAlerts() {
  const btn = $("#alertToggle");
  const label = () => btn.textContent = localStorage.groveAlerts==="on" ? "Disable deadline alerts" : "Enable deadline alerts";
  label();
  btn.onclick = async () => {
    if (localStorage.groveAlerts==="on") localStorage.groveAlerts="off";
    else if (!("Notification" in window) || await Notification.requestPermission()!=="granted") {
      toast("Allow notifications in your browser to enable alerts.");
      return;
    } else localStorage.groveAlerts="on";
    label();
    checkAlerts();
  };
  setInterval(checkAlerts,60000);
}

function checkAlerts() {
  if (state.demo || !state.bootstrapped || localStorage.groveAlerts!=="on" ||
      !("Notification" in window) || Notification.permission!=="granted") return;
  const sent = readPreference("groveSent", {});
  const now = Date.now();
  for (const k of Object.keys(sent)) if (sent[k]<now) delete sent[k];
  const due = deadlines(now).filter(t=>t.hours>0 && t.hours<=24);
  const fresh = due.filter(t=>!sent[[t.item.id,t.due,t.hours<=2?2:24]]);
  if (!fresh.length) return;
  try {
    new Notification("Neo · Upcoming deadlines", {tag:"groveDue",body:fresh.slice(0,3).map(t=>t.item.title+" · "+new Date(t.due).toLocaleString()).join("\n")+(fresh.length>3?"\n+"+(fresh.length-3)+" more":"")});
    for (const t of fresh) sent[[t.item.id,t.due,t.hours<=2?2:24]]=t.due;
    localStorage.groveSent=JSON.stringify(sent);
  } catch { toast("Browser notifications are unavailable."); }
}
function searchRecords() {
  const records = [];
  const add = (kind,item,action,extra="") => {
    const title = item.title || item.name || item.course_name || kind;
    const detail = item.course_code || item.category || item.date || item.teacher_name || "";
    const text = JSON.stringify(item,(k,v)=>["description_html","color","avatar_url"].includes(k)?undefined:v);
    records.push({kind,title,detail,action:action || (()=>showRecord(item,kind)),
      text:(kind+" "+title+" "+extra+" "+text).toLowerCase()});
  };
  for (const [view,[title,description]] of Object.entries(VIEW_META)) add("Page",{title,description},()=>setView(view));
  add("Page",{title:"Settings",description:"theme notifications token preferences backup connection"},openSettingsModal);
  add("Assistant",{title:"Ask Neo",description:"chat study plan"},()=>openAiModal(false));
  for (const c of state.overview?.courses || []) {
    const info = [c.teacher_name,c.teacher_email,state.savedTeacherEmails[c.course_id],c.term].filter(Boolean).join(" · ");
    add("Course",{...c,title:c.name || c.course_name,description_text:info,score:c.current_score,points_possible:100});
  }
  for (const a of state.assignments?.items || []) add("Assignment",a);
  for (const c of state.modules?.modules_by_course || []) for (const m of c.modules) {
    const open = ()=>{state.selectedModuleCourse=c.course_id; state.collapsedModules.clear(); setView("modules");};
    add("Module",{title:m.name,course_code:c.course_code},open);
    for (const i of m.items || []) add("Module item",{...i,course_code:c.course_code,description_text:m.name});
  }
  const seen=new Set();
  for (const cal of [state.calendar,...state.calendarCache.values()]) for (const e of cal?.events || []) {
    if (!seen.has(e.id)) add("Calendar",e);
    seen.add(e.id);
  }
  for (const c of state.grades?.courses || []) {
    const {items,...course}=c;
    add("Grade",{...course,title:c.course_name+" · "+(c.current_grade || c.current_score || "Grades")},()=>{
      state.collapsedGradeCourses.delete(c.course_id); setView("grades");
    });
    for (const a of items || []) add("Grade",{...a,course_code:c.course_code});
  }
  for (const [id,s] of Object.entries(state.syllabi || {})) {
    const course=state.overview?.courses?.find(c=>String(c.course_id)===id);
    add("Syllabus",{...s,title:s.course_name || course?.name || "Syllabus "+id},()=>setView("syllabus"));
  }
  for (const e of state.external?.items || []) add(e.category || "Opportunity",e);
  for (const n of knowledge.notes) add("Note", n, () => selectKnowledgeNote(n));
  for (const m of state.chatHistory) add("Chat",{title:m.content?.slice(0,90),content:m.content},()=>openAiModal(false));
  return records;
}

function installSearch() {
  const input=$("#globalSearch"), box=$("#searchResults");
  let results=[], active=0, timer, records;
  const hide=()=>{clearTimeout(timer); box.hidden=true; input.setAttribute("aria-expanded","false");input.removeAttribute("aria-activedescendant");};
  const select=i=>{
    const result=results[i];
    if (!result) return;
    hide();input.value="";input.blur();result.action();
  };
  function highlight(i) {
    if (!results.length) return;
    box.children[active]?.setAttribute("aria-selected","false");
    active=(i+results.length)%results.length;
    const row=box.children[active];
    row.setAttribute("aria-selected","true");
    row.scrollIntoView({block:"nearest"});
    input.setAttribute("aria-activedescendant",row.id);
  }
  function search() {
    const q=input.value.trim().toLowerCase();
    if (!q) return hide();
    records ||= searchRecords();
    const words=q.split(/\s+/);
    results=records.filter(r=>words.every(w=>r.text.includes(w)))
      .sort((a,b)=>Number(b.title.toLowerCase().includes(q))-Number(a.title.toLowerCase().includes(q)));
    box.innerHTML=results.map((r,i)=>`<button type="button" role="option" tabindex="-1" id="hit${i}" data-hit="${i}"><small>${esc(r.kind)} · ${esc(r.detail)}</small>${esc(r.title)}</button>`).join("") || '<p>No matches in loaded data.</p>';
    box.hidden=false; input.setAttribute("aria-expanded","true");
    if (!results.length) input.removeAttribute("aria-activedescendant");
    highlight(0);
  }
  input.onfocus=()=>{records=null;search();};
  input.oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>{timer=null;search();},90);};
  input.onkeydown=e=>{
    if (e.key==="Escape") {hide();input.value="";input.blur();e.stopPropagation();}
    if (e.key==="Tab") hide();
    if (["ArrowDown","ArrowUp","Enter"].includes(e.key)) {
      e.preventDefault();clearTimeout(timer);
      if (box.hidden || timer) {search();timer=null;}
      if (box.hidden) return;
      if (e.key==="Enter") select(active);
      else highlight(active+(e.key==="ArrowDown"?1:-1));
    }
  };
  box.onclick=e=>{const row=e.target.closest("[data-hit]");if(row) select(+row.dataset.hit);};
  document.addEventListener("pointerdown",e=>{if (!e.target.closest(".search-box")) hide();});
  document.addEventListener("keydown",e=>{
    if ((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="k") {e.preventDefault();input.focus();input.select();}
  });
  document.addEventListener("groveData",()=>{records=null;if (!box.hidden) search();});
}

function overlaps(events) {
  const conflicts = new Set();
  const slots = events.filter(e=>!e.all_day && !e.submitted).map(e=>{
    const start=clockMinutes(e.start_time);
    return {e,start,end:clockMinutes(e.end_time) ?? start+1};
  }).filter(s=>s.start!==null).sort((a,b)=>a.start-b.start);
  let latest;
  for (const slot of slots) {
    if (latest && slot.start<latest.end) {
      conflicts.add(slot.e.id); conflicts.add(latest.e.id);
    }
    if (!latest || slot.end>latest.end) latest=slot;
  }
  return conflicts;
}

function showDay(date, events) {
  const box=$("#dayDialog");
  const conflicts=overlaps(events);
  box.innerHTML=`<div class="planHead"><strong>${esc(friendlyDate(date))}</strong><button class="btn btn-ghost" id="closeDay">Close</button></div>`+
    events.map((e,i)=>`<button class="dayEntry" data-event="${i}"><small>${esc(e.start_time || "All day")} ${e.end_time?"– "+esc(e.end_time):""} ${conflicts.has(e.id)?" · Overlap":""}</small>${esc(e.title)}</button>`).join("") || "";
  if (!events.length) box.insertAdjacentHTML("beforeend","<p>No events for this day.</p>");
  $("#closeDay").onclick=()=>box.close();
  box.querySelectorAll("[data-event]").forEach(b=>b.onclick=()=>{box.close();showRecord(events[b.dataset.event],"Calendar");});
  box.showModal();
}

function backupPrefs() {
  const prefs={};
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith("canvas_") || ["groveBudget","groveAlerts"].includes(key)) prefs[key]=localStorage.getItem(key);
  }
  try {
    if (Object.keys(prefs).length) localStorage.setItem("grovePrevious",JSON.stringify(prefs));
  } catch { /* Keep the current preferences if the browser is full. */ }
}

function editingDashboard() {
  return document.activeElement.matches("input,textarea,select,[contenteditable]") ||
    document.querySelector(".modal-backdrop:not([hidden]),dialog[open],#detailDrawer.open") ||
    Array.from(document.querySelectorAll("#viewContainer input")).some(el=>
      (el.type==="file" && el.files.length) ||
      (["text","number","url","date","email"].includes(el.type) && el.value!==el.defaultValue)) ||
    Array.from(document.querySelectorAll("#viewContainer textarea")).some(el=>el.value!==el.defaultValue);
}

function installStudyTools() {
  installSearch();
  let lastInput=-Infinity, lastTick=Date.now();
  const active=()=>{lastInput=Date.now();};
  for (const event of ["keydown","pointerdown","wheel","touchmove"]) {
    window.addEventListener(event,active,{passive:true});
  }
  window.addEventListener("blur",()=>{lastInput=-Infinity;});
  setInterval(()=>{
    const now=Date.now(), elapsed=now-lastTick;
    lastTick=now;
    if (document.hidden || !document.hasFocus() || !state.overview || now-lastInput>60000 || elapsed<=0 || elapsed>30000) return;
    const key=activityKey();
    const record=readPreference(key,{});
    const today=new Date().toDateString();
    const ms=(record.day===today ? record.ms : 0)+elapsed;
    localStorage.setItem(key,JSON.stringify({day:today,ms}));
  },15000);
  installAlerts();
  $("#restorePrefs").onclick=()=>{
    const prefs=readPreference("grovePrevious",{});
    if (!Object.keys(prefs).length) return toast("No earlier preferences saved yet.");
    if (!confirm("Restore preferences from the start of this session and reload?")) return;
    for (const key of Object.keys(localStorage)) {
      if ((key.startsWith("canvas_") || ["groveBudget","groveAlerts"].includes(key)) && !(key in prefs)) localStorage.removeItem(key);
    }
    for (const [k,v] of Object.entries(prefs)) if (k.startsWith("canvas_") || ["groveBudget","groveAlerts"].includes(k)) localStorage.setItem(k,v);
    location.reload();
  };
  setInterval(()=>{
    if (document.hidden || state.demo || !state.bootstrapped || editingDashboard()) return;
    bootstrapAll(false);
  },300000);
  setInterval(()=>{
    if (state.view==="overview" && state.overview) {
      updateGreeting();
      if (!$("#studyPlan")?.contains(document.activeElement)) renderPlan();
    }
  },60000);
}

function activityKey() {
  return "groveActivity_"+(state.demo?"demo":state.overview?.user?.id || "local");
}
function overviewGreeting(first,now,ms) {
  const hour=now.getHours(),day=now.getDay(),who=first?", "+first:"";
  if (ms>=3600000 && ms%3600000<600000) return "Time for a stretch"+who+"?";
  if (hour>=23 || hour<5) return day%2 ? "Late night studying"+who+"?" : "Staying up late"+who+"?";
  if (day===1 && hour<12) return "Ready for Monday"+who+"?";
  if (day===5 && hour>=12) return "Almost the weekend"+who+"!";
  if (day===6) return "Saturday study session"+who+"?";
  if (day===0 && hour>=15) return "Ready for the week"+who+"?";
  return greeting(first,hour);
}
function updateGreeting() {
  const user=state.overview?.user;
  const first=(user?.short_name || user?.name || "").split(" ")[0];
  const now=new Date(),record=readPreference(activityKey(),{});
  $("#pageTitle").textContent=overviewGreeting(first,now,record.day===now.toDateString()?record.ms:0);
  $("#pageSubtitle").textContent=now.toLocaleDateString(undefined,{weekday:"long",month:"long",day:"numeric"});
}

function meetingFor(id) {
  return readPreference("canvas_meetings", {})[id] || state.syllabi?.[id]?.schedule || {};
}

const weekLabels = {Mon:"M",Tue:"T",Wed:"W",Thu:"Th",Fri:"F",Sat:"Sa",Sun:"Su"};
function meetingLabel(id) {
  const m = meetingFor(id);
  const days = (m.days || []).map(d=>weekLabels[d.slice(0,3)] || d).join(" ");
  const format = t=>{
    const n=clockMinutes(t);
    return n==null ? "" : (Math.floor(n/60)%12 || 12)+":"+String(n%60).padStart(2,"0")+(n>=720?" PM":" AM");
  };
  return [days,[format(m.start_time),format(m.end_time)].filter(Boolean).join("–")].filter(Boolean).join(" · ") || "Schedule unavailable";
}

function meetingEditor(id) {
  const m=meetingFor(id);
  const field = t=>{
    const n=clockMinutes(t);
    return n==null ? "" : String(Math.floor(n/60)).padStart(2,"0")+":"+String(n%60).padStart(2,"0");
  };
  return `<details class="meetingEdit"><summary>Edit class schedule</summary>
    <form data-meeting="${esc(id)}">
    <div>${Object.entries(weekLabels).map(([day,label])=>`<label><input type="checkbox" name="days" value="${day}" ${m.days?.some(d=>d.startsWith(day))?"checked":""}>${label}</label>`).join("")}</div>
    <div><label>Start <input type="time" name="start" required value="${field(m.start_time)}"></label>
    <label>End <input type="time" name="end" required value="${field(m.end_time)}"></label></div>
    <div><button class="btn btn-primary btn-sm">Save on device</button><button type="button" class="btn btn-ghost btn-sm" data-reset>Use syllabus</button></div>
    </form></details>`;
}

function bindMeetings() {
  $$("[data-meeting]").forEach(form=>{
    const id=form.dataset.meeting;
    const save=value=>{
      const all=readPreference("canvas_meetings",{});
      if (value) all[id]=value; else delete all[id];
      localStorage.setItem("canvas_meetings",JSON.stringify(all));
      renderSyllabus();
    };
    form.onsubmit=e=>{
      e.preventDefault();
      const f=new FormData(form), days=f.getAll("days");
      if (!days.length || f.get("start")>=f.get("end")) return toast("Choose meeting days and an end time after the start.");
      save({days,start_time:f.get("start"),end_time:f.get("end"),location:meetingFor(id).location});
    };
    form.querySelector("[data-reset]").onclick=()=>save(null);
  });
}

function attendanceFor(id) {
  const syl=state.syllabi?.[id];
  if(!syl) return {};
  const a=syl.attendance || {};
  const c=state.grades?.courses?.find(c=>String(c.course_id)===String(id));
  const grade=c?.current_score ?? state.overview?.courses?.find(c=>String(c.course_id)===String(id))?.current_score;
  const weight=a.attendance_weight_pct;
  const gradedToday=state.assignments?.items?.some(it=>String(it.course_id)===String(id) && !it.completed &&
    it.due_date_local===fmtDateYMD(new Date()) && /exam|quiz|in.class|lab\b|midterm|presentation/i.test(it.title));
  const facts=[grade!=null?grade+"% in class":"",weight!=null?weight+"% attendance/participation":""].filter(Boolean).join(" · ");
  let verdict="flexible", label="Check policy", reason="I don’t have a clear absence policy. Check the syllabus before missing class.";
  if(gradedToday) {
    verdict="must_go"; label="I’d go"; reason="There’s a possible graded activity today. Check whether it requires you to be there.";
  } else if(a.verdict==="must_go" || a.free_absences===0 || weight>=25) {
    verdict="must_go";label="I’d go";
    reason=a.free_absences===0?"No free absences are listed.":weight>=25?"Attendance or participation carries a lot of weight.":a.explanation || "The syllabus flags a required session.";
  } else if(grade!=null && grade>=85 && ((weight!=null && weight<=10) || a.verdict==="optional")) {
    verdict="optional"; label="One day may be fine";
    reason="You’re doing well. If you have an absence to spare and there’s no quiz, lab or required activity, one day off may be reasonable. Check what you’ll miss and get the notes.";
  } else if(grade!=null && grade<80) {
    label="I’d go"; reason="I’d protect your grade and use class time to catch up.";
  } else if(weight!=null || a.verdict==="optional") {
    reason="Check your remaining absences and today’s in-class work. The category weight alone can’t tell us the cost of one absence.";
  }
  return {...a,verdict,label,explanation:[facts,reason].filter(Boolean).join(". ")};
}

function upNextKey() {
  return "canvas_done_"+(state.demo?"demo":state.overview?.user?.id || "local");
}
function locallyDone(item) {
  return state.doneRecords?.[item.id] === (item.due_at || "undated");
}

function animateNeo(closing=false) {
  const trigger=$("#aiQuickBtn"), panel=$("#aiModal .modal"), face=$("#chatNeo");
  const modal=$("#aiModal");
  if (closing && modal.inert) return;
  modal.inert=closing;
  const complete=()=>{
    if (!modal.inert) return;
    modal.hidden=true;
    modal.inert=false;
    if ($("#settingsModal").hidden) trigger.focus({preventScroll:true});
  };
  if (panel.transitionFx) {
    panel.transitionFx.forEach(f=>f.reverse());
    return;
  }
  if (!panel.animate || matchMedia("(prefers-reduced-motion: reduce)").matches) return complete();
  const a=trigger.getBoundingClientRect(), b=panel.getBoundingClientRect();
  const from=trigger.querySelector("img").getBoundingClientRect(), to=face.getBoundingClientRect();
  if (!a.width || !b.width || !to.width) return complete();
  const shell=document.createElement("div"), icon=face.cloneNode();
  icon.removeAttribute("id");
  const layer=(el,rect)=>{
    Object.assign(el.style,{position:"fixed",left:rect.left+"px",top:rect.top+"px",width:rect.width+"px",height:rect.height+"px",pointerEvents:"none",zIndex:71,transformOrigin:"0 0"});
    document.body.append(el);
  };
  layer(shell,b);layer(icon,to);
  shell.style.borderRadius="14px";
  const transform=(s,t)=>"translate("+(s.left-t.left)+"px,"+(s.top-t.top)+"px) scale("+s.width/t.width+","+s.height/t.height+")";
  const options={direction:closing?"reverse":"normal",duration:440,easing:"cubic-bezier(.2,.82,.21,1)",fill:"both"};
  const fx=[
    modal.animate([{backgroundColor:"transparent"},{backgroundColor:getComputedStyle(modal).backgroundColor}],options),
    shell.animate([{transform:transform(a,b),background:getComputedStyle(trigger).backgroundColor},{transform:"none",background:getComputedStyle(panel).backgroundColor}],options),
    icon.animate([{transform:transform(from,to)},{transform:"none"}],options),
    panel.animate([{opacity:0},{opacity:0,offset:.42},{opacity:1}],options),
    trigger.animate([{opacity:0},{opacity:0,offset:.7},{opacity:1}],options)
  ];
  $("#aiModal").prepend(shell);
  shell.style.zIndex="0";
  face.style.visibility="hidden";
  const finish=()=>{
    fx.forEach(f=>f.cancel());shell.remove();icon.remove();face.style.visibility="";
    panel.transitionFx=null;
    complete();
  };
  panel.transitionFx=fx;
  fx[1].onfinish=finish;
}
