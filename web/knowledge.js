/* Local Knowledge workspace: no model calls, no external dependencies. */
const knowledge = {notes: [], draft: null, dirty: false, query: "", loaded: false, loading: null, saving: false, error: "", collapsed: new Set(), history: [], historyIndex: -1};

async function knowledgeRequest(path = "", method = "GET", body) {
  const response = await fetch("/api/knowledge" + path, {
    method, cache: "no-store",
    ...(body === undefined ? {} : {headers: {"Content-Type":"application/json"}, body: JSON.stringify(body)})
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Could not access your notes.");
  return data;
}

function refreshKnowledge() {
  if (knowledge.loading) return knowledge.loading;
  knowledge.loading = knowledgeRequest().then(data => {
    knowledge.notes = data.notes;
    if (!knowledge.loaded && !knowledge.draft) {
      const last = knowledge.notes.find(n => n.id === localStorage.getItem("jungleLastPage"));
      if (last) {
        knowledge.draft = structuredClone(last);
        rememberKnowledgePage(last.id);
      }
    }
    knowledge.loaded = true;
    knowledge.error = "";
    document.dispatchEvent(new Event("groveData"));
  }).catch(error => {
    knowledge.error = error.message;
  }).finally(() => {
    knowledge.loading = null;
    if (state.view === "knowledge") renderKnowledge();
  });
  return knowledge.loading;
}

function rememberKnowledgePage(id) {
  if (!id || knowledge.history[knowledge.historyIndex] === id) return;
  knowledge.history = knowledge.history.slice(0, knowledge.historyIndex + 1);
  knowledge.history.push(id);
  knowledge.historyIndex = knowledge.history.length - 1;
  localStorage.setItem("jungleLastPage", id);
}

function selectKnowledgeNote(note = null, parentId = null, track = true) {
  if (knowledge.saving) return false;
  if (knowledge.dirty && !confirm("Discard unsaved changes to this page?")) return false;
  knowledge.draft = note ? structuredClone(note) : {
    id: null, title: "", body: "", tags: [], course: null, assignment: null, pinned: false, parent_id: parentId
  };
  if (note) {
    if (track) rememberKnowledgePage(note.id);
    localStorage.setItem("jungleLastPage", note.id);
    for (const ancestor of knowledgeAncestors(note)) knowledge.collapsed.delete(ancestor.id);
  }
  knowledge.dirty = false;
  knowledge.error = "";
  if (state.view !== "knowledge") setView("knowledge");
  else renderKnowledge();
  if (!note) document.querySelector("#knowledgeTitle")?.focus();
  return true;
}

function knowledgeAncestors(note) {
  const seen = new Set([note?.id]);
  const ancestors = [];
  let id = note?.parent_id;
  while (id && !seen.has(id)) {
    seen.add(id);
    const parent = knowledge.notes.find(n => n.id === id);
    if (!parent) break;
    ancestors.unshift(parent);
    id = parent.parent_id;
  }
  return ancestors;
}

function knowledgeHistoryTarget(direction) {
  for (let i = knowledge.historyIndex + direction; i >= 0 && i < knowledge.history.length; i += direction) {
    const note = knowledge.notes.find(n => n.id === knowledge.history[i]);
    if (note) return {note, index:i};
  }
  return null;
}

function stepKnowledgeHistory(direction) {
  const target = knowledgeHistoryTarget(direction);
  if (target && selectKnowledgeNote(target.note, null, false)) {
    knowledge.historyIndex = target.index;
    renderKnowledge();
  }
}

function knowledgeHome() {
  if (knowledge.saving || (knowledge.dirty && !confirm("Discard unsaved changes to this page?"))) return;
  knowledge.draft = null;
  knowledge.dirty = false;
  localStorage.removeItem("jungleLastPage");
  renderKnowledge();
}

function knowledgeMatches(note, query) {
  const text = [note.title, note.body, ...note.tags, note.course?.title, note.assignment?.title]
    .filter(Boolean).join(" ").toLowerCase();
  return query.trim().toLowerCase().split(/\s+/).every(word => text.includes(word));
}

function getKnowledgeCourses() {
  const prefix = state.demo ? "preview:" : "canvas:";
  return getAllKnownCourses().map(c => ({
    id: prefix + c.course_id,
    title: (state.demo ? "Preview · " : "") + (c.name || c.course_name || c.course_code || "Course")
  }));
}

function getKnowledgeAssignments(course) {
  const prefix = state.demo ? "preview:" : "canvas:";
  if (!course?.id.startsWith(prefix)) return [];
  return (state.assignments?.items || []).filter(a => prefix + a.course_id === course.id)
    .map(a => ({id: prefix + a.id, title: a.title}));
}

function knowledgeOptions(options, selected, emptyLabel) {
  const list = [...options];
  if (selected && !list.some(x => x.id === selected.id)) list.unshift(selected);
  return '<option value="">' + esc(emptyLabel) + '</option>' + list.map(x =>
    '<option value="' + esc(x.id) + '"' + (x.id === selected?.id ? " selected" : "") + '>' + esc(x.title) + '</option>'
  ).join("");
}

function renderKnowledgeList() {
  const container = document.querySelector("#knowledgeList");
  if (!container) return;
  const notes = knowledge.notes.filter(n => knowledgeMatches(n, knowledge.query));
  const children = new Map();
  const ids = new Set(knowledge.notes.map(n => n.id));
  for (const n of knowledge.notes) {
    const key = ids.has(n.parent_id) ? n.parent_id : null;
    if (!children.has(key)) children.set(key, []);
    children.get(key).push(n);
  }
  const row = (n, depth = 0, tree = false) => {
    const hasChildren = Boolean(children.get(n.id)?.length);
    const toggle = tree && hasChildren
      ? '<button type="button" class="knowledgeTwist" data-toggle-page="' + esc(n.id) +
        '" aria-expanded="' + String(!knowledge.collapsed.has(n.id)) + '" aria-label="Toggle subpages">' +
        (knowledge.collapsed.has(n.id) ? "▸" : "▾") + '</button>'
      : '<span class="knowledgeTwistSpacer" aria-hidden="true"></span>';
    const trail = knowledgeAncestors(n).map(a => a.title).join(" / ");
    return '<div class="knowledgeTreeRow" style="--pageDepth:' + Math.min(depth, 8) + '">' + toggle +
      '<button type="button" class="knowledgeRow' + (knowledge.draft?.id === n.id ? ' selected' : '') +
      '" data-note="' + esc(n.id) + '"><strong>' + (n.pinned ? '★ ' : '▤ ') + esc(n.title) +
      '</strong>' + (!tree && trail ? '<small>' + esc(trail) + '</small>' : '') + '</button></div>';
  };
  const seen = new Set();
  function treeRows(parent, depth) {
    return (children.get(parent) || []).map(n => {
      if (seen.has(n.id)) return "";
      seen.add(n.id);
      return row(n, depth, true) + (knowledge.collapsed.has(n.id) ? "" : treeRows(n.id, depth + 1));
    }).join("");
  }
  const pinned = !knowledge.query.trim() ? notes.filter(n => n.pinned) : [];
  container.innerHTML = notes.length
    ? (pinned.length ? '<div class="knowledgeGroupTitle">Favorites</div>' + pinned.map(n=>row(n)).join("") : "") +
      '<div class="knowledgeGroupTitle">' + (knowledge.query.trim() ? "Search results" : "Pages") + '</div>' +
      (knowledge.query.trim() ? notes.map(n=>row(n)).join("") : treeRows(null, 0))
    : '<p class="knowledgeEmpty">' + (knowledge.loaded ? (knowledge.query ? "No matching pages." : "Your workspace is empty.") : "Loading pages…") + '</p>';
  container.querySelectorAll("[data-note]").forEach(button => {
    button.onclick = () => selectKnowledgeNote(knowledge.notes.find(n => n.id === button.dataset.note));
  });
  container.querySelectorAll("[data-toggle-page]").forEach(button => {
    button.onclick = () => {
      const id = button.dataset.togglePage;
      if (knowledge.collapsed.has(id)) knowledge.collapsed.delete(id); else knowledge.collapsed.add(id);
      renderKnowledgeList();
      [...container.querySelectorAll("[data-toggle-page]")].find(el=>el.dataset.togglePage===id)?.focus();
    };
  });
  const count = document.querySelector("#knowledgeCount");
  if (count) count.textContent = notes.length + (notes.length === 1 ? " page" : " pages");
}

function knowledgeParentOptions(draft) {
  return knowledgeOptions(knowledge.notes.filter(n => n.id !== draft.id &&
      !knowledgeAncestors(n).some(a => a.id === draft.id)).map(n => ({
    id:n.id, title:[...knowledgeAncestors(n).map(a=>a.title),n.title].join(" / ")
  })), draft.parent_id ? {id:draft.parent_id,title:knowledge.notes.find(n=>n.id===draft.parent_id)?.title || "Parent page"} : null, "Workspace root");
}

function renderKnowledgeQuickPages() {
  const root = document.querySelector("#knowledgeQuickPages");
  if (!root) return;
  const roots = knowledge.notes.filter(n => n.pinned || !n.parent_id).slice(0, 5);
  root.hidden = !roots.length;
  root.innerHTML = roots.map(n => '<button type="button" data-quick-page="' + esc(n.id) +
    '" class="knowledgeQuickPage" title="' + esc(n.title) + '">' + (n.pinned ? '★ ' : '▤ ') + esc(n.title) + '</button>').join("");
  root.querySelectorAll("[data-quick-page]").forEach(button => {
    button.onclick = () => selectKnowledgeNote(knowledge.notes.find(n => n.id === button.dataset.quickPage));
  });
}
document.addEventListener("groveData", renderKnowledgeQuickPages);

function renderKnowledge() {
  renderKnowledgeQuickPages();
  const root = document.querySelector("#viewContainer");
  const draft = knowledge.draft;
  root.innerHTML = `
    <div class="knowledgeShell">
      <section class="card knowledgeSidebar">
        <div class="knowledgeBar"><div><h2>Pages</h2><small id="knowledgeCount"></small></div>
          <button class="btn btn-primary btn-sm" id="knowledgeNew" type="button">+ New page</button></div>
        <label class="field"><span class="knowledgeSrOnly">Search notes</span><input type="search" id="knowledgeSearch" placeholder="Search pages &amp; tags" value="${esc(knowledge.query)}"></label>
        <div id="knowledgeList" class="knowledgeList"></div>
        <button class="btn btn-ghost btn-sm" id="knowledgeReload" type="button">Reload pages</button>
      </section>
      <section class="card knowledgeEditor">
        <div class="knowledgeNavigation">
          <button class="btn btn-ghost btn-sm" type="button" id="knowledgeBack" aria-label="Previous page" ${knowledgeHistoryTarget(-1) ? "" : "disabled"}>←</button>
          <button class="btn btn-ghost btn-sm" type="button" id="knowledgeForward" aria-label="Next page" ${knowledgeHistoryTarget(1) ? "" : "disabled"}>→</button>
          <nav class="knowledgeBreadcrumbs" aria-label="Page path"><button type="button" id="knowledgeHome">Knowledge</button>
          ${draft ? knowledgeAncestors(draft).map(a=>'<span aria-hidden="true">/</span><button type="button" data-ancestor="'+esc(a.id)+'">'+esc(a.title)+'</button>').join("")+'<span aria-hidden="true">/</span><span aria-current="page">'+esc(draft.title || "Untitled")+'</span>' : ""}</nav>
        </div>
        ${knowledge.error ? '<p class="knowledgeError" role="alert">' + esc(knowledge.error) + '</p>' : ''}
        ${draft ? `
        <form id="knowledgeForm">
          <div class="knowledgeBar"><div><h2>${draft.id ? "Edit page" : "New page"}</h2><small id="knowledgeStatus">${knowledge.dirty ? "Unsaved changes" : draft.id ? "Saved locally" : "Not saved yet"}</small></div>
            <label class="knowledgePin"><input type="checkbox" id="knowledgePinned" ${draft.pinned ? "checked" : ""}> Pin</label></div>
          <label class="field"><span>Title</span><input required maxlength="200" id="knowledgeTitle" value="${esc(draft.title)}" placeholder="What are you learning?"></label>
          <label class="field"><span>Parent page</span><select id="knowledgeParent">${knowledgeParentOptions(draft)}</select></label>
          <div class="knowledgeLinks">
            <label class="field"><span>Class</span><select id="knowledgeCourse">${knowledgeOptions(getKnowledgeCourses(), draft.course, "No linked class")}</select></label>
            <label class="field"><span>Assignment</span><select id="knowledgeAssignment" ${!draft.course ? "disabled" : ""}>${knowledgeOptions(getKnowledgeAssignments(draft.course), draft.assignment, "No linked assignment")}</select></label>
          </div>
          <label class="field"><span>Tags (comma separated)</span><input id="knowledgeTags" value="${esc(draft.tags.join(", "))}" placeholder="Java, exam review"></label>
          <label class="field knowledgeBodyField"><span>Notes · Markdown text</span><textarea id="knowledgeBody" maxlength="100000" spellcheck="true" placeholder="Capture an idea, class notes or a project decision…">${esc(draft.body)}</textarea></label>
          <div class="knowledgeBar knowledgeActions">
            <button class="btn btn-primary" id="knowledgeSave" type="submit" ${knowledge.saving ? 'disabled' : ''}>${knowledge.saving ? 'Saving…' : 'Save page'}</button>
            <button class="btn btn-ghost" id="knowledgeExport" type="button">Export .md</button>
            ${draft.id ? '<button class="btn btn-ghost" id="knowledgeChild" type="button">+ Subpage</button>' : ''}
            ${draft.id ? '<button class="btn btn-danger-ghost" id="knowledgeDelete" type="button">Delete</button>' : ''}
          </div>
        </form>` : '<div class="knowledgeWelcome"><h2>Make room for what you know.</h2><p>Capture notes, connect them to classes and assignments, and find them again when you study.</p><button class="btn btn-primary" id="knowledgeStart" type="button">Create a page</button><small>Saved on this device. No AI key required.</small></div>'}
      </section>
    </div>`;
  renderKnowledgeList();
  document.querySelector("#knowledgeBack").onclick = () => stepKnowledgeHistory(-1);
  document.querySelector("#knowledgeForward").onclick = () => stepKnowledgeHistory(1);
  document.querySelector("#knowledgeHome").onclick = knowledgeHome;
  document.querySelectorAll("[data-ancestor]").forEach(button => {
    button.onclick = () => selectKnowledgeNote(knowledge.notes.find(n => n.id === button.dataset.ancestor));
  });
  document.querySelector("#knowledgeChild")?.addEventListener("click", () => selectKnowledgeNote(null, draft.id));
  document.querySelector("#knowledgeNew").onclick = () => selectKnowledgeNote();
  document.querySelector("#knowledgeReload").onclick = () => refreshKnowledge();
  document.querySelector("#knowledgeStart")?.addEventListener("click", () => selectKnowledgeNote());
  document.querySelector("#knowledgeSearch").oninput = event => {
    knowledge.query = event.target.value; renderKnowledgeList();
  };
  if (!draft) return;
  if (knowledge.saving) {
    [...document.querySelector("#knowledgeForm").elements].forEach(el => el.disabled = true);
    return;
  }
  const markDirty = () => {
    knowledge.dirty = true;
    document.querySelector("#knowledgeStatus").textContent = "Unsaved changes";
  };
  for (const [id, key] of [["knowledgeTitle","title"], ["knowledgeBody","body"]]) {
    document.getElementById(id).oninput = event => {draft[key] = event.target.value; markDirty();};
  }
  document.querySelector("#knowledgeTags").oninput = event => {
    draft.tags = [...new Set(event.target.value.split(",").map(x => x.trim()).filter(Boolean))]; markDirty();
  };
  document.querySelector("#knowledgeParent").onchange = event => {draft.parent_id = event.target.value || null; markDirty();};
  document.querySelector("#knowledgePinned").onchange = event => {draft.pinned = event.target.checked; markDirty();};
  document.querySelector("#knowledgeCourse").onchange = event => {
    draft.course = [...getKnowledgeCourses(), draft.course].find(x => x?.id === event.target.value) || null;
    draft.assignment = null;
    const select = document.querySelector("#knowledgeAssignment");
    select.innerHTML = knowledgeOptions(getKnowledgeAssignments(draft.course), null, "No linked assignment");
    select.disabled = !draft.course;
    markDirty();
  };
  document.querySelector("#knowledgeAssignment").onchange = event => {
    draft.assignment = [...getKnowledgeAssignments(draft.course), draft.assignment].find(x => x?.id === event.target.value) || null;
    markDirty();
  };
  document.querySelector("#knowledgeForm").onsubmit = async event => {
    event.preventDefault();
    if (knowledge.saving) return;
    knowledge.saving = true;
    knowledge.error = "";
    // Lock the active form while a revision is in flight.
    const controls = [...event.currentTarget.elements];
    controls.forEach(el => el.disabled = true);
    try {
      const {note} = await knowledgeRequest(draft.id ? "/" + encodeURIComponent(draft.id) : "", draft.id ? "PUT" : "POST", draft);
      knowledge.draft = note;
      rememberKnowledgePage(note.id);
      knowledge.dirty = false;
      knowledge.notes = [note, ...knowledge.notes.filter(n => n.id !== note.id)];
      knowledge.notes.sort((a,b) => Number(b.pinned)-Number(a.pinned) || b.updated_at.localeCompare(a.updated_at));
      document.dispatchEvent(new Event("groveData"));
      toast("Note saved");
    } catch (error) {knowledge.error = error.message;}
    finally {knowledge.saving = false; if (state.view === "knowledge") renderKnowledge();}
  };
  document.querySelector("#knowledgeExport").onclick = () => {
    const markdown = "# " + (draft.title || "Untitled") + "\n\n" +
      [draft.course?.title, draft.assignment?.title, draft.tags.join(", ")].filter(Boolean).join(" · ") + "\n\n" + draft.body;
    const url = URL.createObjectURL(new Blob([markdown], {type:"text/markdown;charset=utf-8"}));
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = (draft.title || "Untitled").replace(/[^a-z0-9 _-]/gi, "_").slice(0,100) + ".md";
    anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  document.querySelector("#knowledgeDelete")?.addEventListener("click", async () => {
    if (knowledge.saving || !confirm("Delete this note permanently?")) return;
    knowledge.saving = true;
    try {
      await knowledgeRequest("/" + encodeURIComponent(draft.id), "DELETE", {revision:draft.revision});
      knowledge.notes = knowledge.notes.filter(n => n.id !== draft.id);
      knowledge.draft = null; knowledge.dirty = false;
      localStorage.removeItem("jungleLastPage");
      document.dispatchEvent(new Event("groveData"));
      toast("Note deleted");
    } catch (error) {knowledge.error = error.message;}
    finally {knowledge.saving = false; if (state.view === "knowledge") renderKnowledge();}
  });
}

function openKnowledge() {
  renderKnowledge();
  if (!knowledge.loaded && !knowledge.loading) refreshKnowledge();
}

window.addEventListener("beforeunload", event => {
  if (knowledge.dirty) {event.preventDefault(); event.returnValue = "";}
});
