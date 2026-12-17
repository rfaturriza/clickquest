type Rect = {x:number; y:number; width:number; height:number}
type Result = {x:number; y:number; hit:boolean; ms:number}

export function score(x:number,y:number,image:Rect,target:Rect,ms:number):Result {
  if (![x,y,image.x,image.y,image.width,image.height,target.x,target.y,target.width,target.height,ms].every(Number.isFinite)
      || image.width<=0 || image.height<=0 || ms<0 || target.x<0 || target.y<0 ||
      target.width<=0 || target.height<=0 || target.x+target.width>1 || target.y+target.height>1)
    throw new RangeError('Invalid geometry or time')
  const u=(x-image.x)/image.width, v=(y-image.y)/image.height
  if(u<0 || u>1 || v<0 || v>1) throw new RangeError('Outside image')
  const hit=u>=target.x && u<=target.x+target.width && v>=target.y && v<=target.y+target.height
  return {x:u,y:v,hit,ms}
}

export function summarize(results:readonly Result[]) {
  const times=results.map(r=>r.ms).sort((a,b)=>a-b)
  const total=times.length
  const hits=results.filter(r=>r.hit).length
  const mid=Math.floor(total/2)
  const medianMs=total===0?null:total%2?times[mid]:(times[mid-1]+times[mid])/2
  return {total,hits,misses:total-hits,rate:total?hits/total:null,medianMs}
}
