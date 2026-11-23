// Copied from Deck Studio (deck-stream-control/youtube-chat-stream.mjs); vStream adds
// `photo` (the author's profile picture URL) to each message for the chat games.
// reads YouTube live chat through the streaming StreamList endpoint, which holds one
// connection open instead of polling — much lighter on the API quota.
import http2 from 'node:http2';

// Minimal protobuf wire reader for the documented YouTube StreamList messages.
// Unknown fields are skipped so new event types do not break text chat.
function varint(n){const bytes=[];do{let b=n%128;n=Math.floor(n/128);bytes.push(b|(n?128:0));}while(n);return Buffer.from(bytes);}
function stringField(n,s){const b=Buffer.from(s);return Buffer.concat([varint(n*8+2),varint(b.length),b]);}
export function fields(buffer){
  const result=new Map();let p=0;
  const read=()=>{let n=0,m=1;for(let i=0;i<10;i++){if(p>=buffer.length)throw Error('Incomplete chat data');const b=buffer[p++];n+=(b&127)*m;if(!(b&128))return n;m*=128;}throw Error('Invalid chat data');};
  while(p<buffer.length){const tag=read(),type=tag%8,key=Math.floor(tag/8);let value;
    if(type===0)value=read();else if(type===2){const size=read();if(size>buffer.length-p)throw Error('Incomplete chat field');value=buffer.subarray(p,p+size);p+=size;}
    else if(type===1){p+=8;}else if(type===5){p+=4;}else throw Error('Unsupported chat data');
    if(p>buffer.length)throw Error('Incomplete chat data');
    if(value!==undefined){if(!result.has(key))result.set(key,[]);result.get(key).push(value);}
  }return result;
}
const first=(f,k)=>f.get(k)?.[0];
const str=(f,k)=>Buffer.isBuffer(first(f,k))?first(f,k).toString('utf8'):'';
// The author's profile picture: the authorDetails string field holding a Google image URL.
const PHOTO=/^https:\/\/(?:yt\d+\.ggpht\.com|yt\d+\.googleusercontent\.com|lh\d+\.googleusercontent\.com)\//;
function photoOf(a){for(const list of a.values())for(const v of list){if(!Buffer.isBuffer(v)||v.length>600)continue;const s=v.toString('utf8');if(PHOTO.test(s))return s;}return'';}
export function decodeChatPage(buffer){
  const page=fields(buffer);
  return {nextPageToken:str(page,100602),offlineAt:str(page,2),items:(page.get(1007)||[]).map(raw=>{
    const item=fields(raw),s=fields(first(item,2)||Buffer.alloc(0)),a=fields(first(item,3)||Buffer.alloc(0));
    return {id:str(item,101),text:str(s,16),type:first(s,1),publishedAt:str(s,4),author:str(a,103),authorId:str(a,10101),photo:photoOf(a),owner:!!first(a,5),member:!!first(a,6),moderator:!!first(a,7)};
  })};
}
export function openChatStream({token,chatId,pageToken,onPage,onError,connect=http2.connect}){
  const client=connect('https://youtube.googleapis.com');let closed=false,pending=Buffer.alloc(0);
  const close=()=>{if(closed)return;closed=true;request.close();client.destroy();};
  const fail=error=>{if(closed)return;close();onError(error);};
  const request=client.request({':method':'POST',':path':'/youtube.api.v3.V3DataLiveChatMessageService/StreamList','content-type':'application/grpc','te':'trailers','authorization':'Bearer '+token,'grpc-accept-encoding':'identity'});
  client.on('error',fail);request.on('error',fail);
  request.on('response',headers=>{if(headers[':status']!==200)fail(Error('YouTube chat connection failed ('+headers[':status']+').'));});
  request.on('trailers',headers=>{if(headers['grpc-status']&&headers['grpc-status']!=='0')fail(Error('YouTube chat: '+decodeURIComponent(headers['grpc-message']||'connection refused')));});
  request.on('data',chunk=>{if(closed)return;try{
    pending=Buffer.concat([pending,chunk]);if(pending.length>8*1024*1024)throw Error('Chat response too large');
    while(pending.length>=5){const size=pending.readUInt32BE(1);if(size>8*1024*1024)throw Error('Chat response too large');if(pending.length<5+size)break;
      if(pending[0]!==0)throw Error('Unsupported chat compression');onPage(decodeChatPage(pending.subarray(5,5+size)));pending=pending.subarray(5+size);
    }
  }catch(e){fail(e);}});
  request.on('end',()=>fail(Error('Chat connection closed. Reconnecting…')));
  request.setTimeout(120000,()=>fail(Error('Chat connection timed out. Reconnecting…')));
  const payload=Buffer.concat([stringField(1,chatId),...['id','snippet','authorDetails'].map(s=>stringField(100,s)),...(pageToken?[stringField(99,pageToken)]:[])]);
  const prefix=Buffer.alloc(5);prefix.writeUInt32BE(payload.length,1);request.end(Buffer.concat([prefix,payload]));
  return close;
}
