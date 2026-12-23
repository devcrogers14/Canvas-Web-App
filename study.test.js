const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const code = fs.readFileSync("web/study.js","utf8");
test("alerts respect preview, permission, completion, and both reminder windows",()=>{
  let now = Date.UTC(2026,11,1,10);
  class Clock extends Date {static now(){return now;}}
  const sent=[];
  class Notification {
    static permission="default";
    constructor(title,data){sent.push(data.body);}
  }
  const due_at=new Date(now+25*3600000).toISOString();
  const state={demo:true,bootstrapped:true,hiddenCourseIds:new Set(),ignoredUpNextIds:new Set(),
    dismissedModuleIds:new Set(),assignments:{items:[{id:1,title:"Lab",due_at},{id:2,title:"Done",completed:true,due_at}]}};
  const localStorage={groveAlerts:"on"};
  const ctx={Date:Clock,Notification,window:{Notification},state,localStorage,
    readPreference:(key,fallback)=>JSON.parse(localStorage[key]||"null")||fallback};
  vm.runInNewContext(code,ctx);
  ctx.checkAlerts();
  state.demo=false;
  ctx.checkAlerts();
  Notification.permission="granted";
  ctx.checkAlerts();
  assert.equal(sent.length,0);
  now+=2*3600000;
  state.demo=true;
  ctx.checkAlerts();
  assert.equal(sent.length,0);
  state.demo=false;
  ctx.checkAlerts();ctx.checkAlerts();
  assert.equal(sent.length,1);
  assert.match(sent[0],/Lab/);
  assert.doesNotMatch(sent[0],/Done/);
  now+=22*3600000;
  ctx.checkAlerts();ctx.checkAlerts();
  assert.equal(sent.length,2);
  now+=2*3600000;
  ctx.checkAlerts();
  assert.equal(sent.length,2);
});
