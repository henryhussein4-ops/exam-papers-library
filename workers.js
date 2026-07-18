const CORS={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"*","Access-Control-Allow-Methods":"GET,OPTIONS"};

function json(obj,status){return new Response(JSON.stringify(obj),{status:status||200,headers:Object.assign({"Content-Type":"application/json; charset=utf-8"},CORS)})}
function text(str,status){return new Response(str,{status:status||200,headers:Object.assign({"Content-Type":"text/plain; charset=utf-8"},CORS)})}

function base(env){return(env.RTDB_URL||"").replace(/\/+$/,"")}

async function rtdbGet(env,path,query,ttl){
const q=query?("&"+query):"";
const url=base(env)+path+".json?auth="+encodeURIComponent(env.RTDB_SECRET||"")+q;
const opt=ttl>0?{cf:{cacheTtl:ttl,cacheEverything:true}}:{cache:"no-store"};
const r=await fetch(url,opt);
if(!r.ok)throw new Error("db "+r.status);
return await r.json();
}
function usageInc(env,id,day){
const url=base(env)+"/usage/"+id+"/"+day+".json?auth="+encodeURIComponent(env.RTDB_SECRET||"");
return fetch(url,{method:"PUT",body:JSON.stringify({".sv":{"increment":1}})});
}

function toArray(obj){const out=[];if(obj&&typeof obj==="object"){for(const k in obj){const v=obj[k]||{};v.id=k;out.push(v)}}return out}
function matchQ(e,terms){if(!terms.length)return true;const hay=(e.search||"")+" "+(e.title||"").toLowerCase()+" "+((e.tags||[]).join(" ")).toLowerCase();return terms.every(t=>hay.indexOf(t)>=0)}
function slimList(arr){return arr.map(e=>({id:e.id,title:e.title||"",category:e.category||"",language:e.language||"",pair:e.pair||"",subject:e.subject||"",year:e.year||"",tags:e.tags||[],snippet:e.snippet||"",createdAt:e.createdAt||0}))}
function asText(arr){return arr.map(e=>"### "+(e.title||"Untitled")+" ["+e.id+"]\ncategory: "+(e.category||"")+" | language: "+(e.language||"")+(e.pair?" | "+e.pair:"")+(e.year?" | year: "+e.year:"")+(e.subject?" | "+e.subject:"")+"\n"+(e.snippet||"")).join("\n\n")}

function zmDay(){return new Date(Date.now()+2*3600*1000).toISOString().slice(0,10).replace(/-/g,"")}

async function loadKeys(env){
const obj=await rtdbGet(env,"/apikeys",null,30);
const map={};
if(obj&&typeof obj==="object"){for(const id in obj){const k=obj[id]||{};if(k.key)map[k.key]={id:id,label:k.label||"",limit:Number(k.dailyLimit||0),enabled:k.enabled!==false}}}
return map;
}

async function loadIndex(env,category){
let obj;
if(category)obj=await rtdbGet(env,"/index",'orderBy=%22category%22&equalTo=%22'+encodeURIComponent(category).replace(/%22/g,"")+'%22',15);
else obj=await rtdbGet(env,"/index",'orderBy=%22createdAt%22&limitToLast=600',15);
const arr=toArray(obj);
arr.sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
return arr;
}

export default{
async fetch(request,env,ctx){
const url=new URL(request.url);
const path=url.pathname.replace(/\/+$/,"")||"/";
if(request.method==="OPTIONS")return new Response(null,{status:204,headers:CORS});

if(path==="/"||path==="/health"){
return json({ok:true,name:"Exam Papers Library API",owner:"World Of Discoveries",endpoints:["/list","/search","/entry/{id}","/categories"],auth:"x-api-key header or ?key="});
}

const provided=request.headers.get("x-api-key")||url.searchParams.get("key")||"";
const master=env.MASTER_KEY&&provided===env.MASTER_KEY;
let keyId=null;

if(!master){
let keys;
try{keys=await loadKeys(env)}catch(e){return json({error:"key store unavailable"},503)}
const cfg=keys[provided];
if(!cfg)return json({error:"invalid api key"},401);
if(!cfg.enabled)return json({error:"api key disabled"},403);
keyId=cfg.id;
if(cfg.limit>0){
const day=zmDay();
let used=0;
try{used=Number(await rtdbGet(env,"/usage/"+keyId+"/"+day,null,0)||0)}catch(e){used=0}
if(used>=cfg.limit)return json({error:"daily search limit reached",limit:cfg.limit,used:used,resets:"00:00 CAT (UTC+2)"},429);
}
}

if(keyId)ctx.waitUntil(usageInc(env,keyId,zmDay()));
const fmt=url.searchParams.get("format")==="text";

try{
if(path==="/categories"){
const arr=await loadIndex(env,"");
const map={};arr.forEach(e=>{const c=e.category||"Other";map[c]=(map[c]||0)+1});
const list=Object.keys(map).map(k=>({category:k,count:map[k]})).sort((a,b)=>b.count-a.count);
return fmt?text(list.map(c=>c.category+" ("+c.count+")").join("\n")):json({count:list.length,categories:list});
}
if(path.startsWith("/entry/")){
const id=path.slice(7);
if(!id)return json({error:"missing id"},400);
const v=await rtdbGet(env,"/entries/"+id,null,15);
if(!v)return json({error:"not found"},404);
v.id=id;
return fmt?text("### "+(v.title||"")+" ["+id+"]\n"+(v.body||"")):json(v);
}
if(path==="/list"||path==="/search"){
const q=(url.searchParams.get("q")||"").trim().toLowerCase();
const category=url.searchParams.get("category")||"";
const language=url.searchParams.get("language")||"";
let limit=parseInt(url.searchParams.get("limit")||"50",10);
if(isNaN(limit)||limit<1)limit=50;if(limit>200)limit=200;
if(path==="/search"&&!q)return json({error:"q is required for /search"},400);
const terms=q?q.split(/\s+/):[];
let arr=await loadIndex(env,category);
if(language)arr=arr.filter(e=>(e.language||"").toLowerCase()===language.toLowerCase());
arr=arr.filter(e=>matchQ(e,terms));
const total=arr.length;
arr=arr.slice(0,limit);
const results=slimList(arr);
return fmt?text(asText(results)||"No results"):json({count:results.length,total:total,results:results});
}
return json({error:"unknown endpoint"},404);
}catch(err){
return json({error:"server error",detail:String(err&&err.message||err)},500);
}
}
};
