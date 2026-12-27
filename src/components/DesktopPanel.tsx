import React,{useEffect,useRef,useState} from "react";
import {MonitorCog,X} from "lucide-react";
import {req} from "../api/mobileClient";
import {bindToDevice} from "../api/smartChat";
export function DesktopPanel({connected,scopes,device}:{connected:boolean;scopes:string[];device:string}){
  const [visible,open]=useState(false);
  const [ready,loaded]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  const frame=useRef<HTMLIFrameElement>(null);
  const active=connected&&scopes.includes("control");
  const sig=scopes.join(",");
  useEffect(()=>{
    if(!active){open(false);return}
    if(!visible)return;
    const el=dialog.current!;
    const api=bindToDevice({req});
    let alive=true;
    const service={
      theme:document.documentElement.dataset.theme,scopes,
      request(method:string,path:string,body:unknown,signal?:AbortSignal){
        if(!alive||!path.startsWith("/api/"))throw Error("请重新打开电脑管理");
        return api.req(method,path,body,undefined,undefined,signal);
      },
      changed(){window.dispatchEvent(new Event("edca-memory-changed"))}
    };
    (window as any).edcaPhoneTools=service;
    loaded(true);el.showModal();
    return ()=>{alive=false;loaded(false);el.close();if((window as any).edcaPhoneTools===service)delete (window as any).edcaPhoneTools}
  },[active,visible,sig,device]);
  return <>{connected&&<button className="btn btn-ghost" onClick={()=>active?open(true):alert("请先升级这台电脑的 EDCA，并在「设备互联」为手机勾选「电脑管理」。")}><MonitorCog size={17}/>电脑管理{!active?" · 待授权":""}</button>}
    {visible&&active&&<dialog className="mc-sheet gt-desktop" ref={dialog} onCancel={e=>{e.preventDefault();if(!(frame.current?.contentWindow as any)?.phoneBack?.())open(false)}}>
      <header><strong>电脑管理 · {device}</strong><button aria-label="返回互联" onClick={()=>{if(!(frame.current?.contentWindow as any)?.phoneBack?.())open(false)}}><X size={18}/></button></header>
      {ready&&<iframe title="电脑管理面板" ref={frame} src="./desk/phone.html"/>}
    </dialog>}
  </>
}
