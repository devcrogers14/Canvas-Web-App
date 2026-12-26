const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");

const source = fs.readFileSync("web/knowledge.js", "utf8");
function workspace() {
  const ctx = vm.createContext({
    window:{addEventListener(){}}, document:{addEventListener(){}},
    localStorage:{setItem(){}}, structuredClone,
    esc: value => String(value ?? "")
  });
  vm.runInContext(source,ctx);
  return code => vm.runInContext(code,ctx);
}
test("page paths, search, and parent exclusions", () => {
  const run = workspace();
  run(`knowledge.notes = [
    {id:"root", title:"School", tags:[], body:""},
    {id:"child", parent_id:"root", title:"CS", tags:["Java"], body:"loops"},
    {id:"leaf", parent_id:"child", title:"Exam", tags:[], body:"arrays"}
  ]`);
  assert.equal(run('knowledgeAncestors(knowledge.notes[2]).map(x=>x.title).join("/")'), "School/CS");
  assert.equal(run('knowledgeMatches(knowledge.notes[1], "Java loops")'), true);
  assert.doesNotMatch(run('knowledgeParentOptions(knowledge.notes[0])'), /value="child"|value="leaf"/);
  assert.match(run('knowledgeParentOptions(knowledge.notes[2])'), /School \/ CS/);
});
test("page history supports previous and next, skips deleted entries", () => {
  const run = workspace();
  run(`knowledge.notes = [{id:"a"},{id:"b"},{id:"c"}]; 
    rememberKnowledgePage("a"); rememberKnowledgePage("b"); rememberKnowledgePage("c");`);
  assert.equal(run('knowledgeHistoryTarget(-1).note.id'), "b");
  run('knowledge.historyIndex = 0');
  assert.equal(run('knowledgeHistoryTarget(1).note.id'), "b");
  run('knowledge.notes = knowledge.notes.filter(n=>n.id!=="b")');
  assert.equal(run('knowledgeHistoryTarget(1).note.id'), "c");
});
