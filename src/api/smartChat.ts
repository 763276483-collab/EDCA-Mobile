import {loadServerConfig, req} from "./mobileClient";
import {loadTsnetPrefs} from "./tsnetPrefs";

export type Mission = {
  mission_id:string; status:string; prompt_preview:string; calls_used:number; calls_reserved:number;
  max_calls?:number; pause_reason:string; wakeup_schedule_id:string; wakeup_retries_used:number;
  wakeup_max_retries:number; difficulty?:{effort?:string}; manual_effort?:string;
  budget_state:{windows:Record<string,{used_pct_points:number;max_pct_points:number}>};
};
export const windows = [
  ["codex","codex","Codex"], ["antigravity","gemini","Gemini"], ["antigravity","claude_gpt","Claude / GPT"]
].flatMap(([agent_type,pool,label])=>["5h","weekly"].map(window_key=>({
  agent_type,pool,label,window_key,key:[agent_type,pool,window_key].join(":")
})));
export const uid=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,"0")).join("");
const client=uid();
export function connection(){
  const prefs=loadTsnetPrefs();
  return prefs.mode==="tsnet" ? JSON.stringify([prefs.mode,prefs.selectedPeerId,prefs.mockMode]) : JSON.stringify(loadServerConfig());
}
export function bindToDevice<T extends object>(api:T):T{
  const bound=connection();
  return new Proxy(api,{get(obj,key){
    const value=Reflect.get(obj,key);
    if(typeof value!=="function")return value;
    return async (...args:unknown[])=>{
      if(bound!==connection())throw Error("连接已切换，请重新打开群聊");
      const result=await Reflect.apply(value,obj,args);
      if(bound!==connection())throw Error("连接已切换，请在原电脑核对结果");
      return result;
    };
  }});
}
export function mobileSession(gid:string){
  const origin=connection();
  const base="/api/mobile/v1/groups/"+encodeURIComponent(gid)+"/";
  function verify(){
    if(origin!==connection()) throw Error("连接已切换，请重新选择电脑和群聊");
  }
  async function call(method:string,path:string,params?:Record<string,unknown>,signal?:AbortSignal){
    verify();
    if(signal?.aborted) throw Error("已取消上传");
    const body=method==="POST"?{...params,client_id:client}:params;
    if(new TextEncoder().encode(JSON.stringify({method,path:base+path,body})).length>131072)
      throw Error("消息过长，请缩短正文");
    const res=await req(method,base+path,body,undefined,undefined,signal);
    verify();
    if(!res?.ok) throw Error(res?.error || "电脑端未确认操作");
    return res;
  }
  async function check(){
    try {
      const caps=await call("GET","capabilities");
      if(caps.version!==1 || !caps.budgets || !caps.chunk_bytes) throw Error("版本不兼容");
      return caps;
    } catch(e:any) {
      throw Error("无法确认协作功能，请检查连接、群聊授权及电脑端版本。"+e.message);
    }
  }
  return {call,check,verify};
}
export type Session=ReturnType<typeof mobileSession>;
const table=Array.from({length:256},(_,v)=>{
  for(let k=0;k<8;k++) v=(v&1)?0xedb88320^(v>>>1):v>>>1;
  return v;
});
export async function upload(session:Session,files:File[],signal:AbortSignal,onProgress:(n:number)=>void){
  const active:string[]=[];
  const cancel=async()=>Promise.all(active.map(id=>session.call("POST","uploads/"+id+"/cancel",{}).catch(()=>{})));
  async function part(action:string,data:Record<string,unknown>){
    for(let attempt=0;;attempt++){
      if(signal.aborted) throw Error("上传已取消");
      try {return await session.call("POST","uploads"+action,data,signal)}
      catch(e:any){
        if(signal.aborted || attempt>=2 || e.code==="device_not_authorized") throw e;
        await new Promise(resolve=>setTimeout(resolve,350*(attempt+1)));
      }
    }
  }
  try {
    const caps=await session.check();
    const step=Math.min(81920,caps.chunk_bytes);
    if(!Number.isInteger(step)||step<1 || files.length>caps.max_files || files.some(f=>f.size>caps.max_bytes))
      throw Error("超过电脑端的文件数量或大小限制");
    const total=files.reduce((a,f)=>a+f.size,0);
    let sent=0;
    for(const f of files){
      const {upload_id:id}=await part("",{size:f.size,name:f.name,upload_key:uid()});
      active.push(id);
      let crc=0xffffffff;
      for(let offset=0;offset<f.size;offset+=step){
        if(signal.aborted) throw Error("上传已取消");
        const bytes=new Uint8Array(await f.slice(offset,offset+step).arrayBuffer());
        let raw="";
        for(let n=0;n<bytes.length;n+=8192) raw+=String.fromCharCode(...bytes.subarray(n,n+8192));
        for(const b of bytes) crc=table[(crc^b)&255]^(crc>>>8);
        const res=await part("/"+id+"/chunk",{offset,data:btoa(raw)});
        if(res.offset!==offset+bytes.length) throw Error("分片位置不一致");
        sent+=bytes.length;
        onProgress(Math.floor(sent*100/total));
      }
      const res=await part("/"+id+"/finish",{crc32:(crc^0xffffffff)>>>0});
      if(res.attachment_id!==id || res.size!==f.size) throw Error("文件校验失败");
    }
    return {ids:active,cancel};
  }catch(e){await cancel();throw e}
}
export function budgetSpec(amounts:Record<string,string>){
  const calls=amounts.calls?.trim();
  if(calls && (!/^\d+$/.test(calls) || +calls<1 || +calls>10000))throw Error("调用上限须为 1 至 10000 的整数");
  const limits=windows.filter(w=>amounts[w.key]?.trim()).map(({agent_type,pool,window_key,key})=>{
    const n=Number(amounts[key]);
    if(!(n>0 && n<=100))throw Error("额度须大于 0 且不超过 100 个百分点");
    return {agent_type,pool,window_key,max_pct_points:n};
  });
  return (calls || limits.length)?{max_calls:calls?+calls:undefined,window_budgets:limits}:undefined;
}

