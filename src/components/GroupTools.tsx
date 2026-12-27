import React,{useEffect,useState} from "react";
import {Monitor,RefreshCw,ChevronRight} from "lucide-react";
import {mobileApi,req,type Goal,type GroupDetail,type GroupMember,type GroupSummary} from "../api/mobileClient";
import {bindToDevice} from "../api/smartChat";
import type {TsnetPeerInfo} from "../api/tsnetPlugin";
import {formatPeerShortName,getPeerAddress} from "../api/tsnetPrefs";
import {Sheet} from "./SmartChat";
import {SelectField} from "./SelectField";
import "../styles/group-tools.css";

type Base={detail:GroupDetail;reload:()=>Promise<void>};
function useGroupAction({detail,reload}:Base){
  const [busy,processing]=useState(false);
  const [status,note]=useState("");
  const [api]=useState(()=>bindToDevice({req}));
  async function execute(method:string,path:string,payload?:object,success?:string){
    if(busy)return;
    processing(true);note("");
    try{
      const data=await api.req(method,"/api/groups/"+encodeURIComponent(detail.group.group_id)+path,payload);
      if(!data.ok)throw Error(data.error||"操作未完成");
      await reload();
      note(success||"已保存");
      return true;
    }catch(e:any){note(e.message||"请求失败，请核对当前电脑状态");return false}
    finally{processing(false)}
  }
  return {execute,busy,status};
}

type Snapshot={state:string; role?:string; groups?:GroupSummary[]};
export function DeviceBoard({peers,active,select,current}:{peers:TsnetPeerInfo[];active:string;select:(p:TsnetPeerInfo,gid?:string)=>void;current:(gid:string)=>void}){
  const [show,open]=useState(false);
  const [rows,setRows]=useState<Record<string,Snapshot>>({});
  const [revision,refresh]=useState(0);
  const ids=JSON.stringify(peers.map(p=>[p.id,p.online]));
  useEffect(()=>{
    if(!show)return;
    let valid=true;
    setRows({});
    const api=bindToDevice(mobileApi);
    for(const p of peers){
      const save=(s:Snapshot)=>{if(valid)setRows(r=>({...r,[p.id]:s}))};
      if(!p.online){save({state:"已离线"});continue}
      void (async()=>{
        try{
          const h=await api.health(undefined,p.id);
          const role=h.device_role==="client"?"副电脑":h.device_role==="host"?"主电脑":"电脑";
          if(!h.ok||!h.scopes?.includes("chat"))return save({role,state:"需在该电脑授予群聊权限"});
          if(!valid)return;
          const {groups}=await api.groupList(p.id);
          save({role,groups,state:groups?.length?groups.length+" 个群":"还没有群聊"});
        }catch(e:any){save({state:e.message||"暂时无法连接"})}
      })()
    }
    return ()=>{valid=false}
  },[show,ids,revision]);
  return <><button className="gt-open" onClick={()=>open(true)}><Monitor size={14}/>跨电脑群聊 <ChevronRight size={14}/></button>
    {show&&<Sheet title="跨电脑群聊" close={()=>open(false)}>
      <p>选择群聊后，消息、附件和任务都在该电脑上处理。另一台电脑上的任务会继续运行。</p>
      {peers.map(p=>{const r=rows[p.id];return <div className="gt-peer" key={p.id}>
        <b>{r?.role||"电脑"} · {formatPeerShortName(p)} {p.id===active?"（当前）":""}</b>
        <small>{getPeerAddress(p)} · {r?.state||"正在检查授权…"}</small>
        {r?.groups?.map(g=><button className="mc-choice" key={g.group_id} onClick={()=>{open(false);if(p.id===active)current(g.group_id);else select(p,g.group_id)}}>
          <span>{g.name}</span><small>{g.active_run||g.status==="running"?"执行中":(g.member_count??0)+" 位成员"} ›</small></button>)}
        {r?.groups&&!r.groups.length&&p.id!==active&&<button onClick={()=>{open(false);select(p)}}>切换至这台电脑建群</button>}
      </div>})}
      {!peers.length&&<p>请先在设备互联中启动私网。</p>}
      <footer><button onClick={()=>refresh(n=>n+1)}><RefreshCw size={15}/>刷新</button></footer>
    </Sheet>}
  </>
}

export function SessionActions(props:Base&{member:GroupMember;enabled:boolean}){
  const {member:m,enabled}=props;
  const {execute,busy,status}=useGroupAction(props);
  const action=(op:string,msg:string)=>{
    if(window.confirm(m.display_name+" · "+msg))void execute("POST","/members/"+encodeURIComponent(m.member_id)+"/"+op,{},"已更新成员会话");
  };
  return <div className="gt-member">
    {m.context_stats&&<small>上下文约 {(m.context_stats.est_tokens||0).toLocaleString()} tokens · {m.context_stats.percent}%</small>}
    <div><button disabled={busy||!enabled} onClick={()=>action("compact","压缩上下文并用摘要开始新会话？")}>压缩上下文</button>
    <button disabled={busy||!enabled||!m.session_id} onClick={()=>action("reset-session","解除当前会话绑定？原始聊天文件仍保留。")}>重置会话</button>
    <button disabled={busy||!enabled} onClick={()=>void execute("PATCH","/members/"+encodeURIComponent(m.member_id),{enabled:!m.enabled})}>{m.enabled?"停用":"启用"}</button></div>
    {status&&<small role="status">{status}</small>}
  </div>
}
const states:Record<string,string>={todo:"待推进",in_progress:"进行中",blocked:"受阻",done:"完成"};
const blank={goal_id:"",title:"",acceptance:"",status:"todo",progress_note:"",assignee_member_id:""};
export function GroupTools(props:Base&{device:string;memory:boolean;control:boolean;connected:boolean;spaces:{name:string;space_id:string}[]}){
  const {detail,device,memory,control,connected,spaces}=props;
  const {execute,busy,status}=useGroupAction(props);
  const g=detail.group,p=g.policy||{};
  const [edit,set]=useState(()=>({name:g.name,description:g.description||"",workspace_dir:g.workspace_dir,space_id:g.space_id,max_rounds:g.max_rounds,access_mode:g.access_mode,auto_save_memory:g.auto_save_memory}));
  const [net,network]=useState(!!p.allow_network);
  const [install,confirmInstall]=useState(p.confirm_tool_install!==false);
  const [dirs,workspaces]=useState((p.extra_workspaces||[]).join("\n"));
  const [goal,update]=useState<Goal>(blank);
  const [who,whoSet]=useState("");
  const [lead,leadSet]=useState("");
  const goals=detail.goals||[];
  const members=detail.members.filter(m=>m.enabled);
  const memberOpts=members.map(m=>({value:m.member_id,label:m.display_name}));
  const stop=busy||!connected||!!detail.active_run;
  const saveGoal=async()=>{
    const {goal_id,...data}=goal;
    if(await execute(goal_id?"PATCH":"POST","/goals"+(goal_id?"/"+encodeURIComponent(goal_id):""),data,"目标已保存"))update(blank);
  };
  return <div className="gt-box mc-settings">
    <strong>{device}</strong><p>{g.workspace_dir||"使用电脑默认工作区"}</p>
    <details><summary>长期目标 · {goals.filter(x=>x.status==="done").length}/{goals.length}</summary>
      {goals.map(x=><button key={x.goal_id} className="gt-goal" onClick={()=>update(x)}><span>{x.title}</span><small>{states[x.status]} ›</small></button>)}
      <label>目标名称<input value={goal.title} placeholder="如完成副电脑联调" onChange={e=>update({...goal,title:e.target.value})}/></label>
      <label>验收标准<textarea value={goal.acceptance||""} onChange={e=>update({...goal,acceptance:e.target.value})}/></label>
      <div className="gt-field"><span className="gt-field-label">负责人</span><SelectField className="gt-select" title="选择负责人" value={goal.assignee_member_id||""} onChange={v=>update({...goal,assignee_member_id:v})} options={[{value:"",label:"自动分配"},...memberOpts]}/></div>
      {goal.goal_id&&<>
        <div className="gt-field"><span className="gt-field-label">进度</span><SelectField className="gt-select" title="选择进度" value={goal.status} onChange={v=>update({...goal,status:v})} options={Object.keys(states).map(s=>({value:s,label:states[s]}))}/></div>
        <label>备注<input value={goal.progress_note||""} onChange={e=>update({...goal,progress_note:e.target.value})}/></label>
        <button onClick={()=>update(blank)}>取消编辑</button><button disabled={stop} onClick={async()=>{if(confirm("删除这个目标？")&&await execute("DELETE","/goals/"+encodeURIComponent(goal.goal_id)))update(blank)}}>删除目标</button>
      </>}
      <button className="mc-primary" disabled={stop||!goal.title.trim()} onClick={saveGoal}>{goal.goal_id?"更新目标":"添加目标"}</button>
    </details>
    <details><summary>群资料与工作区</summary>
      <label>群名称<input value={edit.name} onChange={e=>set({...edit,name:e.target.value})}/></label>
      <label>群说明<textarea value={edit.description} onChange={e=>set({...edit,description:e.target.value})}/></label>
      <label>工作目录<input value={edit.workspace_dir} onChange={e=>set({...edit,workspace_dir:e.target.value})}/></label>
      <div className="gt-field"><span className="gt-field-label">记忆空间</span><SelectField className="gt-select" title="选择记忆空间" value={edit.space_id} onChange={v=>set({...edit,space_id:v})} options={spaces.map(s=>({value:s.space_id,label:s.name}))}/></div>
      <label>最大分工轮数<input type="number" min={1} max={6} value={edit.max_rounds} onChange={e=>set({...edit,max_rounds:+e.target.value})}/></label>
      <div className="gt-field"><span className="gt-field-label">代码权限</span><SelectField className="gt-select" title="选择代码权限" value={edit.access_mode} onChange={v=>set({...edit,access_mode:v as typeof edit.access_mode})} options={[{value:"read_only",label:"只读"},{value:"workspace_write",label:"读写代码"}]}/></div>
      {memory&&<label><input type="checkbox" checked={!!edit.auto_save_memory} onChange={e=>set({...edit,auto_save_memory:e.target.checked})}/>自动保存记忆</label>}
      <button className="mc-primary" disabled={stop||!edit.name.trim()||!Number.isInteger(edit.max_rounds)||edit.max_rounds<1||edit.max_rounds>6} onClick={()=>{
        const patch=Object.fromEntries(Object.entries(edit).filter(([k,v])=>v!==g[k as keyof GroupSummary]));
        if(Object.keys(patch).length&&confirm("将修改 "+device+" 的群设置，已有计划可能受影响。确认保存？"))void execute("PATCH","",patch,"群资料已更新");
      }}>保存群资料</button>
    </details>
    <details><summary>协作权限</summary>
      {control?<><label>额外工作目录，每行一个<textarea value={dirs} onChange={e=>workspaces(e.target.value)}/></label>
      <label><input type="checkbox" checked={net} onChange={e=>network(e.target.checked)}/>允许联网下载依赖</label>
      <label><input type="checkbox" checked={install} onChange={e=>confirmInstall(e.target.checked)}/>安装工具前确认</label>
      <button className="mc-primary" disabled={stop} onClick={()=>{if(confirm("确认更改 "+device+" 上的工作目录授权和协作权限？"))void execute("PATCH","/policy",{extra_workspaces:dirs.split("\n").map(s=>s.trim()).filter(Boolean),allow_network:net,confirm_tool_install:install})}}>更新权限</button></>:<p>请在这台电脑的「设备互联」中单独授予电脑管理权限。</p>}
    </details>
    <details><summary>总结交接</summary>{memory?<><p>调用一次所选成员整理群聊记录并写入记忆库。</p>
      <div className="gt-field"><span className="gt-field-label">总结人</span><SelectField className="gt-select" title="选择总结人" value={who} onChange={v=>whoSet(v)} options={[{value:"",label:"选择成员"},...memberOpts]}/></div>
      <div className="gt-field"><span className="gt-field-label">接任主 Agent</span><SelectField className="gt-select" title="选择接任主 Agent" value={lead} onChange={v=>leadSet(v)} options={[{value:"",label:"保持不变"},...memberOpts]}/></div>
      <button disabled={!who||stop} className="mc-primary" onClick={()=>{if(confirm("开始总结并存入记忆？"))void execute("POST","/summarize-handoff",{member_id:who,new_lead_member_id:lead},"已开始总结交接")}}>开始交接</button></>:<p>需要该电脑授予记忆库权限。</p>}</details>
    {status&&<p role="status">{status}</p>}
  </div>
}
