import React,{useState,useEffect,useRef} from "react";
import {Paperclip,Film,SlidersHorizontal,FileText,X,Wallet,Settings2,Clock3,ArrowUp,Check} from "lucide-react";
import {mobileApi,type GroupDetail} from "../api/mobileClient";
import {mobileSession,uid,upload,budgetSpec,windows,type Mission,type Session} from "../api/smartChat";
import {SelectField} from "./SelectField";
import "../styles/smart-chat.css";

type Fields=Record<string,string>;
type Props={detail:GroupDetail;connected:boolean;reload:()=>Promise<void>};
const size=(n:number)=>n>=1048576?(n/1048576).toFixed(1)+" MiB":Math.max(1,Math.ceil(n/1024))+" KiB";
const labels:Record<string,string>={paused_budget:"预算用尽",paused_quota:"等待额度",paused_blocked:"待确认",paused_ready:"可继续",paused_untrackable:"需确认额度",running:"进行中",queued:"排队中"};
const levels:Record<string,string>={follow_group:"跟随群",auto:"自动",low:"低",medium:"中",high:"高",xhigh:"极高"};
export function Sheet({title,close,children}:{title:string;close:()=>void;children:React.ReactNode}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const el=ref.current!;el.showModal();return ()=>el.close()},[]);
  return <dialog className="mc-sheet" aria-label={title} ref={ref} onCancel={close} onClick={e=>{if(e.target===ref.current)close()}}>
    <section><header><strong>{title}</strong><button aria-label="关闭" onClick={close}><X size={19}/></button></header>{children}</section>
  </dialog>
}
function NumberBox({label,value,set,hint="",integer=false}:{label:string;value?:string;set:(v:string)=>void;hint?:string;integer?:boolean}){
  return <label className="mc-number">{label}<input type="text" inputMode={integer?"numeric":"decimal"} value={value||""} placeholder={hint} maxLength={9} onChange={e=>set(e.target.value.trim())}/></label>
}
function Attachment({file,remove,disabled}:{file:File;remove:()=>void;disabled:boolean}){
  const [preview,setPreview]=useState("");
  useEffect(()=>{
    if(!/^image\/(png|webp|jpeg|gif|avif)$/i.test(file.type))return;
    const url=URL.createObjectURL(file);setPreview(url);
    return ()=>URL.revokeObjectURL(url);
  },[file]);
  return <div className="mc-file">
    {preview?<img src={preview} alt=""/>:file.type.startsWith("video/")?<Film size={21}/>:<FileText size={21}/>}
    <div><b>{file.name}</b><small>{size(file.size)}</small></div>
    <button disabled={disabled} aria-label={"移除 "+file.name} onClick={remove}><X size={16}/></button>
  </div>
}
function Budget({initial,save,close}:{initial:Fields;save:(v:Fields)=>void;close:()=>void}){
  const [values,set]=useState(initial);
  const [error,fail]=useState("");
  const field=(key:string)=>({value:values[key],set:(v:string)=>set({...values,[key]:v})});
  return <Sheet title="任务资金" close={close}>
    <p>本次任务的主 Agent 和子 Agent 共用预算。用完暂停，留空不限。</p>
    <NumberBox label="总调用次数上限" {...field("calls")} hint="不限" integer/>
    <h4>订阅额度 · 百分点</h4>
    <p>按账户剩余比例估算。其他任务与在途调用可能导致超出，严格控制请设置调用次数。</p>
    <div className="mc-limits">{windows.map(w=><NumberBox key={w.key} label={w.label+(w.window_key==="5h"?" · 5 小时":" · 每周")} {...field(w.key)} hint="不限"/>)}</div>
    {error&&<p role="alert">{error}</p>}
    <footer><button onClick={()=>set({})}>清空</button><button className="mc-primary" onClick={()=>{try{budgetSpec(values);save(values);close()}catch(e:any){fail(e.message)}}}>保存预算</button></footer>
  </Sheet>
}
export function WakeSettings({detail,reload,connected}:Props){
  const p=detail.group.policy||{};
  const [auto,toggle]=useState(!!p.auto_effort_enabled);
  const [wake,enable]=useState(p.quota_auto_wakeup!==false);
  const [timeout,setTimeoutMin]=useState(String(p.agent_timeout_minutes??240));
  const [heartbeat,setHeartbeat]=useState(String(p.watchdog_check_minutes??20));
  const [buffer,buf]=useState(String(p.quota_wakeup_buffer_minutes??3));
  const [retry,count]=useState(String(p.quota_max_retries??6));
  const [delay,wait]=useState(String(p.quota_fallback_wait_minutes??60));
  const [status,note]=useState("");
  const [busy,lock]=useState(false);
  const submit=async()=>{
    lock(true);note("");
    try{
      if(![buffer,retry,delay].every(s=>/^\d+$/.test(s))|| +buffer>60||+retry<1||+retry>30||+delay<5||+delay>720)
        throw Error("缓冲 0–60 分钟，重试 1–30 次，兜底 5–720 分钟");
      if(![timeout,heartbeat].every(s=>/^\d+$/.test(s)) || +timeout<20||+timeout>720||+heartbeat<1||+heartbeat>120)throw Error("超时范围 20–720 分钟，巡检间隔 1–120 分钟");
      const api=mobileSession(detail.group.group_id);
      const caps=await api.check();
      if(!caps.modes && (+timeout!==(p.agent_timeout_minutes??240)||+heartbeat!==(p.watchdog_check_minutes??20)))throw Error("请先升级电脑端再修改运行时限");
      await api.call("PATCH","policy",{...(caps.modes?{agent_timeout_minutes:+timeout,watchdog_check_minutes:+heartbeat}:{}),auto_effort_enabled:auto,quota_auto_wakeup:wake,quota_max_retries:+retry,quota_wakeup_buffer_minutes:+buffer,quota_fallback_wait_minutes:+delay});
      await reload();note("已保存群设置");
    }catch(e:any){note(e.message)}finally{lock(false)}
  };
  return <div className="mc-settings">
    <h4>协作偏好</h4>
    <label><input type="checkbox" disabled={busy} checked={auto} onChange={e=>toggle(e.target.checked)}/>按难度自动调整思考强度</label>
    <p>简单任务用低档，复杂任务用高档。单次手动选择优先。</p>
    <h4>额度与唤醒</h4>
    <label><input type="checkbox" disabled={busy} checked={wake} onChange={e=>enable(e.target.checked)}/>订阅额度恢复后自动唤醒</label>
    <p>由电脑端复核并继续。任务预算用完仍需手动追加。</p>
    {wake&&<div className="mc-limits">
      <NumberBox label="缓冲（分钟）" value={buffer} set={buf} integer/>
      <NumberBox label="最多重试（次）" value={retry} set={count} integer/>
      <NumberBox label="无重置时间时等待（分钟）" value={delay} set={wait} integer/>
    </div>}
    <details><summary>运行时限与巡检</summary><div className="mc-limits">
      <NumberBox label="超时（分钟）" value={timeout} set={setTimeoutMin} integer/>
      <NumberBox label="巡检间隔（分钟）" value={heartbeat} set={setHeartbeat} integer/>
    </div></details>
    <button className="mc-primary" disabled={!connected||busy} onClick={submit}>保存协作设置</button>
    {status&&<p role="status">{status}</p>}
  </div>
}
function MissionActions({m,api,reload,close}:{m:Mission;api:Session;reload:()=>Promise<void>;close:()=>void}){
  const [values,set]=useState<Fields>({});
  const previous=useRef({key:"",id:""});
  const [busy,lock]=useState(false);
  const [error,fail]=useState("");
  const [confirm,rebase]=useState(false);
  const field=(k:string)=>({value:values[k],set:(v:string)=>set({...values,[k]:v})});
  const entries=Object.entries(m.budget_state?.windows||{});
  const paused=m.status.startsWith("paused");
  const submit=async(action:string)=>{
    if(busy)return;
    if(action==="cancel"&&!window.confirm("取消这项任务及关联唤醒？"))return;
    lock(true);fail("");
    try{
      const payload:Record<string,unknown>={};
      if(action==="topup"){
        const adds:Record<string,number>={};
        for(const [key] of entries)if(values[key]){
          if(!(+values[key]>0&&+values[key]<=100))throw Error("请填写有效的追加百分点");
          adds[key]=+values[key];
        }
        if(values.calls&&(!/^\d+$/.test(values.calls)||+values.calls<1))throw Error("追加次数须为正整数");
        Object.assign(payload,{add_calls:values.calls?+values.calls:undefined,add_window_pct:adds,rebase_windows:confirm,auto_resume:true});
      }
      await api.check();
      const key=JSON.stringify([action,payload]);
      if(previous.current.key!==key)previous.current={key,id:uid()};
      payload.request_id=previous.current.id;
      const res=await api.call("POST","missions/"+m.mission_id+"/"+action,payload);
      await reload();
      if(res.resume_error){set({});throw Error(res.resume_error)}
      close();
    }catch(e:any){fail(e.message)}finally{lock(false)}
  };
  return <>
    <p>{m.prompt_preview}</p>
    <div className="mc-count">已调用 {m.calls_used} / {m.max_calls??"不限"} 次{m.calls_reserved>0?" · 已预留 "+m.calls_reserved+" 次":""}</div>
    {m.pause_reason&&<p>{m.pause_reason}</p>}
    {m.status==="paused_quota"&&<p>唤醒重试 {m.wakeup_retries_used} / {m.wakeup_max_retries}</p>}
    {paused&&m.max_calls!=null&&<NumberBox label="追加次数" {...field("calls")} integer/>}
    {entries.map(([k,w])=>{
      const rule=windows.find(x=>x.key===k);
      const title=rule?rule.label+(rule.window_key==="5h"?" · 5h":" · 周"):k;
      return <div key={k}><p>{title}　已用 {w.used_pct_points.toFixed(2)} / {w.max_pct_points} 个百分点</p>
        {paused&&<NumberBox label={title+" 追加百分点"} {...field(k)}/>}</div>
    })}
    {m.status==="paused_untrackable"&&<label><input type="checkbox" checked={confirm} onChange={e=>rebase(e.target.checked)}/>确认以当前额度重新建立基线</label>}
    {error&&<p role="alert">{error}</p>}
    <footer><button disabled={busy} onClick={()=>submit("cancel")}>取消任务</button>
      {paused&&(confirm||Object.values(values).some(Boolean)||m.status==="paused_budget"||m.status==="paused_untrackable"
        ?<button disabled={busy} className="mc-primary" onClick={()=>submit("topup")}>追加并继续</button>
        :<button disabled={busy} className="mc-primary" onClick={()=>submit("resume")}>继续任务</button>)}</footer>
  </>
}
function Missions({detail,reload,api}:{detail:GroupDetail;reload:()=>Promise<void>;api:Session}){
  const [selected,select]=useState("");
  const list=(detail.missions||[]).filter(m=>labels[m.status]).sort((a,b)=>Number(b.status.startsWith("paused"))-Number(a.status.startsWith("paused")));
  const m=list.find(x=>x.mission_id===selected)||list[0];
  const close=()=>select("");
  if(!m)return null;
  const wake=detail.schedules?.find(x=>x.schedule_id===m.wakeup_schedule_id&&x.enabled);
  return <>
    <button className="mc-task" onClick={()=>select(m.mission_id)}>
      <Clock3 size={15}/><strong>{labels[m.status]}</strong><span>{wake?.next_run_at?new Date(wake.next_run_at).toLocaleString():m.calls_used+" / "+(m.max_calls??"不限")+" 次"}</span>
      <b>管理{list.length>1?" · "+list.length:""} ›</b>
    </button>
    {selected&&list.some(x=>x.mission_id===selected)&&<Sheet title="任务管理" close={close}>
      <SelectField ariaLabel="选择任务" title="选择任务" className="mc-select-btn" value={selected} onChange={v=>select(v)}
        options={list.map(x=>({value:x.mission_id,label:`${labels[x.status]} · ${x.prompt_preview||x.mission_id.slice(-6)}`}))} />
      {wake?.next_run_at&&<p>预计复核 {new Date(wake.next_run_at).toLocaleString()}</p>}
      <MissionActions key={selected} m={m} api={api} reload={reload} close={close}/>
    </Sheet>}
  </>
}

type Result=Awaited<ReturnType<typeof mobileApi.groupSendMessage>>;
type Pending={id:string;body:Record<string,unknown>};
const modes={dev:"任务协作",council:"参谋讨论",goal:"持久推进"};
type Mode=keyof typeof modes;
const defaults={mode:"dev" as Mode,council_rounds:2,max_steps:5,budget_minutes:40};
export type Draft={target:string;plan:typeof defaults;text:string;files:File[];level:string;amounts:Fields;pending:Pending|null};

export function SmartComposer({detail,connected,reload,scope,target,running,settings,onSent,onPending,drafts}:Props&{
  drafts:Map<string,Draft>;scope:string;target:string;running:boolean;settings:()=>void;
  onSent:(r:Result)=>void;onPending:(value:string)=>void;
}){
  const gid=detail.group.group_id;
  const [api]=useState(()=>mobileSession(gid));
  const [previous]=useState(()=>drafts.get(scope));
  const [plan,planSet]=useState(previous?.plan||defaults);
  const [text,edit]=useState(previous?.text||"");
  const [level,choose]=useState(previous?.level||"follow_group");
  const [amounts,setAmounts]=useState<Fields>(previous?.amounts||{});
  const [files,setFiles]=useState<File[]>(previous?.files||[]);
  const [panel,open]=useState("");
  const [progress,update]=useState(-1);
  const [busy,lock]=useState(false);
  const [warning,fail]=useState(previous?.pending?"上次发送结果未知，请先核对群消息。":"");
  const picker=useRef<HTMLInputElement>(null);
  const media=useRef<HTMLInputElement>(null);
  const request=useRef<AbortController|null>(null);
  const alive=useRef(true);
  const uncertain=useRef<Pending|null>(previous?.pending||null);
  useEffect(()=>{alive.current=true;return ()=>{alive.current=false;request.current?.abort()}},[]);
  // Per-connection, in-memory only. Never restore text without its file and budget settings.
  useEffect(()=>{
    if(!busy){
      if(plan.mode!=="dev"||text||files.length||level!=="follow_group"||Object.values(amounts).some(Boolean))
        drafts.set(scope,{target,plan,text,files,level,amounts,pending:uncertain.current});
      else drafts.delete(scope);
      if(drafts.size>12)drafts.delete(drafts.keys().next().value!);
    }
  },[drafts,scope,text,files,level,amounts,busy,plan,target]);
  const change=edit;
  const add=(e:React.ChangeEvent<HTMLInputElement>)=>{
    const next=Array.from(e.target.files||[]);
    e.target.value="";
    open("");
    if(files.length+next.length>8)return fail("每条消息最多添加 8 个附件");
    if(next.some(f=>!f.size||f.size>104857600))return fail("文件为空或超过单件 100 MiB 上限");
    fail("");setFiles([...files,...next]);
  };
  const budget=budgetSpec(amounts);
  const special=plan.mode!=="dev";
  const advanced=special||!!budget||level!=="follow_group"||files.length>0;
  const summary=[budget?.max_calls?budget.max_calls+" 次":"",budget?.window_budgets.length?budget.window_budgets.length+" 个窗口":""].filter(Boolean).join(" · ");
  async function send(mode:"queue"|"interject"){
    const prompt=text.trim();
    if(!connected||request.current||(!prompt&&!files.length))return;
    if(new TextEncoder().encode(JSON.stringify(prompt)).length>122880)return fail("正文太长，请分段发送或作为文件添加");
    const controller=new AbortController();
    request.current=controller;lock(true);fail("");
    let staged:Awaited<ReturnType<typeof upload>>|undefined;
    try{
      api.verify();
      if(special&&!uncertain.current){
        if(target)throw Error("请先切回全群，再发起"+modes[plan.mode]);
        if(plan.mode==="goal"&&!detail.goals?.some(x=>["todo","in_progress"].includes(x.status)))throw Error("请在群设置中添加可推进的长期目标");
        if(!(await api.check()).modes?.includes(plan.mode))throw Error("请升级目标电脑的协作服务");
      }
      let res:Result;
      if(advanced||uncertain.current){
        if(!uncertain.current){
          if(files.length)update(0);
          staged=await upload(api,files,controller.signal,update);
          if(controller.signal.aborted||!alive.current)throw Error("上传已取消");
          const manual=!["auto","follow_group"].includes(level);
          const body={...(special?plan:{}),content:prompt,attachment_ids:staged.ids,target_member_id:target,
            delivery_mode:mode,effort_mode:manual?"manual":level,manual_effort:manual?level:"",budget};
          uncertain.current={id:uid(),body};
          drafts.set(scope,{target,plan,text,files,level,amounts,pending:uncertain.current});
        }
        update(-1);onPending(prompt||"发送附件");
        const {id,body}=uncertain.current;
        try{
          res=await api.call("POST","messages",{...body,request_id:id});
        }catch(e:any){
          if(e.status>=400&&e.status<500){uncertain.current=null;await staged?.cancel()}
          throw e;
        }
      }else{
        onPending(prompt);
        res=await mobileApi.groupSendMessage(gid,prompt,target,mode);
      }
      if(!res.ok)throw Error(res.error||"发送失败");
      uncertain.current=null;
      drafts.delete(scope);
      if(alive.current){
        change("");setFiles([]);setAmounts({});choose("follow_group");planSet(defaults);
        onSent(res);
      }
    }catch(e:any){
      if(controller.signal.aborted)await staged?.cancel();
      if(alive.current)fail(controller.signal.aborted?"已取消上传，附件仍保留":uncertain.current?
        "尚未确认是否送达。请核对群消息，重试将沿用原请求编号。":e.message||"发送失败");
    }finally{
      request.current=null;
      if(alive.current){update(-1);lock(false);onPending("")}
    }
  }
  const disabled=busy||!connected||(!text.trim()&&!files.length);
  const frozen=busy||!!uncertain.current;
  return <>
    <div className="mc-plan"><button disabled={frozen} onClick={()=>open("mode")} aria-label="协作模式">{modes[plan.mode]} ▾</button>
      <span>{plan.mode==="goal"?plan.max_steps+" 步 · "+plan.budget_minutes+" 分钟":plan.mode==="council"?plan.council_rounds+" 轮讨论":target?"指定成员":detail.group.max_rounds+" 轮分工"}</span>
      <button disabled={frozen} onClick={settings}>目标与设置</button></div>
    <Missions api={api} detail={detail} reload={reload}/>
    {warning&&<div className={warning.startsWith("已取消")?"mc-hint":"mc-error"} role="alert">{warning}
      {uncertain.current&&<button onClick={()=>{uncertain.current=null;fail("");change("");setFiles([]);setAmounts({});choose("follow_group");planSet(defaults)}}>已核对，清空草稿</button>}
    </div>}
    <div className="mc-compose">
      {files.length>0&&<div className="mc-files" aria-label={"已添加 "+files.length+" 个附件"}>{files.map((file,i)=>
        <Attachment key={i+file.name+file.lastModified} file={file} disabled={frozen} remove={()=>{fail("");setFiles(files.filter((_,n)=>i!==n))}}/>)}</div>}
      {progress>=0&&<div className="mc-progress"><progress max={100} value={progress}/>{progress}% <button onClick={()=>request.current?.abort()}>取消上传</button></div>}
      <textarea rows={2} value={text} disabled={frozen} onChange={e=>{fail("");change(e.target.value)}}
        placeholder={running?"补充要求，或加入排队…":target?"向所选成员发送消息…":"输入任务，或添加文件与照片…"}/>
      <div className="mc-tools">
        <input hidden type="file" multiple ref={picker} onChange={add} aria-label="选择文件"/>
        <input hidden type="file" multiple accept="image/*,video/*" ref={media} onChange={add} aria-label="选择照片和视频"/>
        <button aria-label="添加附件" disabled={frozen} onClick={()=>open("files")}><Paperclip size={19}/>{files.length>0&&<sup>{files.length}</sup>}</button>
        <button aria-label="思考强度" disabled={frozen} onClick={()=>open("level")}><SlidersHorizontal size={15}/>{level==="follow_group"?(detail.group.policy?.auto_effort_enabled?"自动":"思考"):levels[level]}</button>
        <button aria-label="任务资金" disabled={frozen} className={budget?"chosen":""} onClick={()=>open("budget")}><Wallet size={15}/>{budget?"已设":"预算"}</button>
        <div style={{flex:1}}/>
        {running&&!special&&!uncertain.current&&<button disabled={disabled} onClick={()=>send("interject")}>插话</button>}
        <button aria-label={running?"排队":"发送"} className="mc-send" disabled={disabled} onClick={()=>send("queue")}>
          {uncertain.current&&!busy?"重试":running?"排队":<ArrowUp size={20}/>}</button>
      </div>
      {budget&&<button className="mc-summary" disabled={frozen} onClick={()=>open("budget")}>任务资金 · {summary}　›</button>}
    </div>
    {panel==="mode"&&<Sheet title="协作模式" close={()=>open("")}>
      <p>选择这条消息的执行方式。参谋讨论与持久推进由全群参与，运行中只支持排队。</p>
      {(Object.keys(modes) as Mode[]).map(k=><button className="mc-choice" key={k} aria-pressed={plan.mode===k} onClick={()=>planSet({...plan,mode:k})}>{modes[k]}{plan.mode===k&&<Check size={18}/>}</button>)}
      {plan.mode==="council"&&<><p>第一轮独立作答，第二轮交叉评议，最后由主 Agent 汇总。</p>
        <SelectField ariaLabel="讨论轮数" title="讨论轮数" className="mc-select-btn" value={String(plan.council_rounds)} onChange={v=>planSet({...plan,council_rounds:+v})} options={[{value:"1",label:"1 轮讨论"},{value:"2",label:"2 轮讨论"}]}/></>}
      {plan.mode==="goal"&&<><p>按长期目标依次推进，达到任一限制后暂停。</p>
        <div className="mc-limits">{(["max_steps","budget_minutes"] as const).map(k=><div className="mc-number" key={k}><span>{k==="max_steps"?"步数上限":"分钟上限"}</span>
          <SelectField className="mc-select-btn" title={k==="max_steps"?"步数上限":"分钟上限"} value={String(plan[k])} onChange={v=>planSet({...plan,[k]:+v})}
            options={(k==="max_steps"?Array.from({length:12},(_,i)=>i+1):Array.from({length:48},(_,i)=>5*(i+1))).map(n=>({value:String(n),label:String(n)}))} /></div>)}</div></>}
      <footer><button onClick={()=>{open("");settings()}}>管理目标</button><button className="mc-primary" onClick={()=>open("")}>完成</button></footer>
    </Sheet>}
    {panel==="files"&&<Sheet title="添加附件" close={()=>open("")}>
      <p>最多 8 件，每件不超过 100 MiB。点击发送后上传至当前群的电脑。</p>
      <button className="mc-choice" onClick={()=>{open("");media.current?.click()}}><Film size={20}/>照片和视频</button>
      <button className="mc-choice" onClick={()=>{open("");picker.current?.click()}}><FileText size={20}/>浏览文件</button>
    </Sheet>}
    {panel==="budget"&&<Budget initial={amounts} close={()=>open("")} save={setAmounts}/>}
    {panel==="level"&&<Sheet title="本次思考强度" close={()=>open("")}>
      <p>自动模式按任务难度选择强度。可用档位取决于成员模型。</p>
      {Object.entries(levels).map(([k,label])=><button key={k} className="mc-choice" aria-pressed={k===level} onClick={()=>{choose(k);open("")}}>{label}{level===k&&<Check size={18}/>}</button>)}
      <button className="mc-choice" onClick={()=>{open("");settings()}}><Settings2 size={18}/>群默认设置与自动唤醒</button>
    </Sheet>}
  </>
}

