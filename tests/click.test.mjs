import test from 'node:test'
import assert from 'node:assert/strict'
import {score,summarize} from '../src/core/click.ts'
const image={x:20,y:10,width:400,height:200}
const target={x:0.5,y:0.5,width:0.5,height:0.5}
const click=(x,y,t=1)=>score(x,y,image,target,t)
test('position independent of screen size and origin',()=>{
  assert.deepEqual(click(320,160),score(75,75,{x:0,y:0,width:100,height:100},target,1))
})
test('inclusive edges and invalid geometry',()=>{
  assert.ok(click(420,210).hit && click(220,110).hit)
  assert.equal(click(20,10).hit,false)
  for(const x of [19,421,NaN]) assert.throws(()=>click(x,50),RangeError)
  assert.throws(()=>score(30,30,image,{...target,x:0.8},1),RangeError)
  assert.throws(()=>click(30,30,-1),RangeError)
})
test('no data has no median or success rate',()=>{
  assert.deepEqual(summarize([]),{total:0,hits:0,misses:0,rate:null,medianMs:null})
})
test('counts and numeric median for odd and even sample sizes',()=>{
  const list=[click(20,10,200),click(250,150,50)]
  assert.deepEqual(summarize(list),{total:2,hits:1,misses:1,rate:0.5,medianMs:125})
  assert.equal(summarize([...list,click(250,150,100)]).medianMs,100)
})
