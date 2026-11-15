// Recheck when a visitor returns, including restoration from the browser's page cache.
// Wait for material editing or quote review to finish before replacing displayed prices.
export function installAutomaticPrices({refresh,isBusy,windowObject=window,documentObject=document}) {
  let timer=null,pending=false,lastAttempt=Date.now();
  const clear=()=>{if(timer!==null)windowObject.clearTimeout(timer);timer=null;};
  const visible=()=>documentObject.visibilityState!=='hidden';
  const run=async()=>{
    timer=null;
    if(!visible()){pending=false;return;}
    if(isBusy()){timer=windowObject.setTimeout(run,1000);return;}
    pending=false;lastAttempt=Date.now();
    await refresh({automatic:true});
  };
  const request=()=>{
    clear();
    if(!visible()){pending=false;return;}
    pending=true;
    timer=windowObject.setTimeout(run,Math.max(150,1500-(Date.now()-lastAttempt)));
  };
  const resumedEditing=()=>{if(pending)request();};
  const leaving=()=>{clear();pending=false;};
  windowObject.addEventListener('pageshow',request);
  windowObject.addEventListener('focus',request);
  windowObject.addEventListener('pagehide',leaving);
  documentObject.addEventListener('visibilitychange',request);
  documentObject.addEventListener('close',resumedEditing,true);
  documentObject.addEventListener('focusout',resumedEditing,true);
  return()=>{
    leaving();
    windowObject.removeEventListener('pageshow',request);
    windowObject.removeEventListener('focus',request);
    windowObject.removeEventListener('pagehide',leaving);
    documentObject.removeEventListener('visibilitychange',request);
    documentObject.removeEventListener('close',resumedEditing,true);
    documentObject.removeEventListener('focusout',resumedEditing,true);
  };
}
