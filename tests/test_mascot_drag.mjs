import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";

test("compact pointer drag moves & saves without expanding; tap and keyboard still expand",()=>{
  const js=fs.readFileSync(new URL("../web/mascot.js",import.meta.url),"utf8");
  const source=js.slice(js.indexOf("    function bindDrag(button)"),js.indexOf("    bindDrag(sprite);"));
  const element=new EventTarget();
  element.setPointerCapture=()=>{};
  let saved=0, expanded=0, x=320, y=650;
  const classList=new Set();
  const root={classList:{add:s=>classList.add(s),remove:s=>classList.delete(s)},getBoundingClientRect:()=>({left:x,top:y})};
  const bind=vm.runInNewContext(source+"\nbindDrag",{root,place:(a,b)=>{x=a;y=b;},save:()=>saved++});
  bind(element);
  element.addEventListener("click",()=>expanded++);
  function fire(type,props={}){
    const ev=new Event(type,{cancelable:true});
    Object.assign(ev,{pointerId:1,isPrimary:true,pointerType:"touch",button:0,clientX:340,clientY:670},props);
    element.dispatchEvent(ev);
  }
  fire("pointerdown"); fire("pointermove",{clientX:339}); fire("pointermove",{clientX:240,clientY:600});
  assert.deepEqual([x,y],[220,580]); assert(classList.has("is-dragging"));
  fire("pointerup"); fire("click",{detail:1});
  assert.equal(saved,1); assert.equal(expanded,0); assert(!classList.has("is-dragging"));
  fire("pointerdown",{clientX:240,clientY:600}); fire("pointerup"); fire("click",{detail:1});
  assert.equal(expanded,1);
  fire("keydown",{key:"ArrowLeft",shiftKey:true});
  assert.equal(x,178); assert.equal(saved,2);
  fire("click",{detail:0}); assert.equal(expanded,2);
});
