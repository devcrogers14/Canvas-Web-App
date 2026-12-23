async function runBrowserChecks() {
  const wait = ms=>new Promise(resolve=>setTimeout(resolve,ms));
  let passed=0;
  const check=(v,label)=>v ? passed++ : failures.push(label);
  try {
    for(let n=0;n<50 && !state.bootstrapped;n++) await wait(100);
    check(state.bootstrapped && state.demo,"demo startup");
    check($("#studyBudget"),"planner rendered");
    check(!$("#ovOpenAiBtn") && !$("#planChat"),"one Neo trigger");
    $("#upToggle").click();check($("#upBody").hidden,"fold");
    $("#upToggle").click();check(!$("#upBody").hidden,"unfold");
    const before=$("#upToggle").textContent;
    $("#doneAll").click();check(!$("#doneAll") && $("#undoDone"),"local completion");
    $("#undoDone").click();check($("#upToggle").textContent===before,"undo");
    for (const jump of ["week","late"]) {
      const button=document.querySelector("[data-jump-due="+jump+"]");
      const count=Number(button.querySelector(".kpi-value").textContent);
      button.click();check(state.view==="assignments" && getFilteredAssignments().length===count,"KPI "+jump);
      setView("overview");
    }
    setView("syllabus");
    const form=$("[data-meeting]");
    form.querySelector("input[value=Mon]").checked=true;
    form.elements.start.value="09:30";form.elements.end.value="12:04";
    form.requestSubmit();
    check(meetingLabel(form.dataset.meeting).includes("9:30 AM"),"schedule save");
    setView("overview");
    check($("#viewContainer").textContent.includes("9:30 AM"),"schedule overview");
    check(greeting("CJ",23).includes("Staying up late"),"late greeting");
    check(greeting("CJ",18).includes("Good evening"),"evening greeting");
    check(overlaps([{id:1,start_time:"9:00 AM",end_time:"10:00 AM"},{id:2,start_time:"09:30"}]).size===2,"overlap");
    check(freeBlocks(new Date(2026,3,4,10),[{start_time:"10:15",end_time:"11:00"}],30).flat().join()==="600,615,660,675","class gaps");
    for (const btn of $$(".nav-item[data-view]")) {
      btn.click();
      await wait(100);
      check((btn.dataset.view==="overview" ? $("#pageTitle").textContent!=="Overview" : $("#pageTitle").textContent===VIEW_META[btn.dataset.view][0]) && $("#viewContainer").innerText.trim().length>10 && !$("#errTryDemo"),btn.dataset.view);
      if(btn.dataset.view==="calendar" && $(".dayNumber")){
        $(".dayNumber").click();check($("#dayDialog").open,"day panel");$("#dayDialog").close();
      }
      const input=$("#globalSearch");
      input.focus();input.value="Starlight";input.dispatchEvent(new Event("input"));
      await wait(150);
      check($("#searchResults").innerText.includes("Starlight award"),"global search "+btn.dataset.view);
      input.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter"}));
      check($("#drawerTitle").textContent==="Starlight award","open match "+btn.dataset.view);
      closeDetailDrawer();
    }
    setView("external");
    for (const [id,val] of [["extTitle","my draft"],["extCat","Scholarship"],["extNotes","keep me"]]) {
      const field=$("#"+id); field.value=val; field.dispatchEvent(new Event("input"));
    }
    $("#extToggle").click();
    check($("#extPanel").hidden,"draft hidden");
    const names=()=>$$(".item-list .item-title").map(x=>x.textContent.trim()).join(",");
    check(names()==="Charlie,Zulu,Bravo,Alpha,Starlight award","default due "+names());
    for(const [sort,order] of [["name","Bravo,Charlie,Zulu"],["type","Zulu,Bravo,Charlie"],["status","Bravo,Zulu,Charlie"],["due","Charlie,Zulu,Bravo"]]) {
      $("#extSort").value=sort;$("#extSort").dispatchEvent(new Event("change"));
      check(names()===order+",Alpha,Starlight award","sort "+sort);
      check($$(".sheetLink").every(a=>a.hash.endsWith("&range=A"+({Bravo:3,Alpha:4,Charlie:2,Zulu:2}[a.closest(".item-main").querySelector(".item-title").textContent.trim()]))),"sheet link "+sort);
    }
    $("[data-ext-cat=intern]").click();
    check(names()==="Zulu,Bravo,Alpha","internship filter");
    $("#extToggle").click();
    check(!$("#extPanel").hidden && $("#extTitle").value==="my draft" && $("#extCat").value==="Scholarship" && $("#extNotes").value==="keep me","draft restored");
    check(searchRecords().some(r=>r.text.includes("perlstein")),"syllabus search");
    setView("overview");
    $("#studyBudget").value="30";$("#studyBudget").dispatchEvent(new Event("change"));
    check(localStorage.getItem("groveBudget")==="30","budget saved");
    $("#aiQuickBtn").click();check(!$("#aiModal").hidden,"Neo chat");
    await wait(550);
    check($("#chatNeo").naturalWidth>0 && !$("#chatNeo").style.visibility,"Neo landed");
    closeAiModal();
    await wait(520);
    check($("#aiModal").hidden && !$("#chatNeo").style.visibility,"closed");
    openAiModal();await wait(90);closeAiModal();await wait(550);
    check($("#aiModal").hidden && !$("#chatNeo").style.visibility,"interrupted");
    check($("#globalSearch").getBoundingClientRect().width>60,"search visible");
    check($("#studyPlan img").complete && $("#studyPlan img").naturalWidth>0,"Neo icon");
    check(document.documentElement.scrollWidth<=innerWidth,"page width");
  } catch(e) {failures.push(String(e));}
  document.title=(failures.length?"FAIL ":"PASS ")+passed+" · Study Jungle";
  showSyncNote(document.title+" · "+(failures.join(" / ")||"Browser checks complete"));
}
runBrowserChecks();
