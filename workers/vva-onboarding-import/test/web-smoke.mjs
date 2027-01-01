// No customer data or microphone. Requires Node 22+ and ws.
import WebSocket from 'ws';
const base='https://sync-voice-web.realsyncdynamics.workers.dev';
const origin='https://voice.realsyncdynamicsai.de';
const timeout=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let ok=false;
for(let n=0;n<12;n++){
  try {
    const response=await fetch(base+'/voice/check',{headers:{Origin:origin},signal:AbortSignal.timeout(5000)});
    if(response.headers.get('access-control-allow-origin')===origin && (await response.json()).ready===true){ok=true;break;}
  } catch {}
  await timeout(5000);
}
if(!ok)throw Error('Voice service not ready');
const socket=new WebSocket(base.replace('https:', 'wss:')+'/voice?consent=1',{origin});
const timer=setTimeout(()=>{socket.terminate();process.exitCode=1;},25000);
let configured=false, heard=false;
socket.on('message',raw=>{
  const msg=JSON.parse(raw.toString());
  if(msg.type==='session.updated'&&!configured){
    configured=true;
    socket.send(JSON.stringify({type:'response.create'}));
  }
  if(configured && ['response.output_audio.delta','response.audio.delta'].includes(msg.type) && msg.delta?.length>16){
    heard=true;
    socket.close();
  }
  if(msg.type==='error')socket.close();
});
socket.on('error',()=>{process.exitCode=1});
socket.on('close',()=>{
  clearTimeout(timer);
  if(!heard)process.exitCode=1;
  else console.log('SYNC Voice: Grok audio received.');
});
