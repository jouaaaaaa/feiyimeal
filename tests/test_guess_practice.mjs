import assert from "node:assert/strict";
import {test} from "node:test";
import {makePractice} from "../web/guess-practice.js";
const dishes = ["省级","市级","县级"].map((level,i)=>({id:String(i), name:"菜"+i, city:"地"+i,
  province:"省"+i, level, ingredients:["米"], techniques:["磨"]}));
test("practice is unscored, resumable, and never uses explicitly unverified entries",()=>{
  const day="2026-12-09", pool=[...dishes,{...dishes[0],id:"pending",verified:"待核实"}];
  const game=makePractice(pool,day);
  assert.equal(game.view().total,3);
  game.act("hint");
  assert.ok(game.view().current.hint);
  game.act("answer","nonexistent");
  assert.equal(game.view().results.length,0);
  for(let i=0;i<3;i++) {
    const q=game.view().current;
    assert.ok(q.choices.every(o=>o.id!=="pending"));
    game.act("answer",dishes[i].id);
  }
  const finished=game.view();
  assert.equal(finished.earned,0);
  assert.equal(finished.current,null);
  assert.deepEqual(finished.results.map(r=>[r.correct,r.hinted,r.points]),[[true,true,0],[true,false,0],[true,false,0]]);
  assert.deepEqual(makePractice(pool,day,JSON.parse(JSON.stringify(game.run))).view(),finished);
  assert.equal(makePractice(pool,"2026-12-10",game.run).view().results.length,0);
  assert.equal(makePractice(pool,day,{...game.run,signature:"wrong"}).view().results.length,0);
});
