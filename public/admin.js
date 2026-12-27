const $=id=>document.getElementById(id);
const show=(id,value)=>{$(id).textContent=value};
const fmt=n=>n.toLocaleString('zh-CN');
const date=t=>new Date(t+28800000).toISOString().slice(0,16).replace('T',' ');
const short=day=>new Date(day*86400000).toISOString().slice(5,10);
const names=new Intl.DisplayNames('zh-CN',{type:'region'});
const region=code=>code==='XX'?'未知地区':names.of(code);
const channels={direct:'直接或未知',x:'X / Twitter',github:'GitHub',google:'Google',bing:'必应',baidu:'百度',telegram:'Telegram',other:'其他网站'};
let data,world,token='',metric='visitors',pending=false;
const node=(tag,text='')=>{const el=document.createElement(tag);el.textContent=text;return el};
function svg(tag,attrs,parent){
  const el=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [key,value] of Object.entries(attrs)) el.setAttribute(key,value);
  parent.append(el);
  return el;
}
function message(value=''){
  show('error',value);
  $('error').hidden=!value;
}
function session(value){
  token=value;
  try {
    if(value) sessionStorage.setItem('loopdrop.admin',value);
    else sessionStorage.removeItem('loopdrop.admin');
  }catch{}
  $('login').hidden=!!value;
  $('logout').hidden=$('dashboard').hidden=true;
  if (!token) {
    data=null;
    $('gifLeaders').replaceChildren();
    document.querySelector('tbody').replaceChildren();
    $('password').focus();
  }
}
async function api(action,body={}){
  const response=await fetch('/api/admin/'+action,{
    method:'POST',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(12000),
    headers:{'Content-Type':'application/json','X-LoopDrop-Session':token},body:JSON.stringify(body)
  });
  if (response.status===401) {
    session('');
    throw new Error(action==='login'?'管理密码不正确。':'登录已过期，请重新登录。');
  }
  if(response.status===429) throw new Error('请求过于频繁，请稍等一分钟。');
  if(!response.ok) throw new Error('请求失败，请稍后重试。');
  return response.json();
}
function setOptions(id,key,value){
  for(const b of $(id).children)b.setAttribute('aria-pressed',String(b.dataset[key]===String(value)));
}
function ranking(id,rows){
  const target=$(id);
  target.replaceChildren();
  if(!rows.length) target.append(node('p','这段时间还没有来源记录。'));
  for(const r of rows){
    const row=node('div');row.className='row';
    const label=node('span',id==='countries'?region(r.name):channels[r.name]);
    if(id==='countries') label.prepend(node('b',r.name==='XX'?'—':r.name));
    row.append(label,node('span',fmt(r.visitors)),node('span',fmt(r.clicks)));
    target.append(row);
  }
}
function drawMap(){
  if(!world || !data)return;
  const map=$('map'),tip=$('tip');
  map.replaceChildren();tip.hidden=true;
  const rows=data.countries.slice().sort((a,b)=>b[metric]-a[metric]);
  const index=new Map(rows.map(r=>[r.name,r]));
  const peak=Math.max(1,...rows.filter(r=>world[r.name]).map(r=>r[metric]));
  const land=svg('g',{},map), dots=svg('g',{},map);
  for (const [code,shape] of Object.entries(world)){
    const entry=index.get(code);
    const value=entry?.[metric] || 0;
    const weight=Math.sqrt(value/peak);
    const group=svg('g',{},land);
    const info=region(code)+' · '+fmt(entry?.visitors||0)+' 个独立 IP · '+fmt(entry?.clicks||0)+' 个点击 IP';
    const hover=()=>{tip.textContent=info;tip.hidden=false};
    if(shape.path){
      svg('path',{d:shape.path,fill:value?'hsl(217 79% '+(87-30*weight)+'%)':'#dce5f2'},group);
      group.onpointerenter=group.onclick=hover;
    }
    if(value){
      const [cx,cy]=shape.at;
      const mark=svg('circle',{cx,cy,r:3+weight*4},dots);
      mark.onpointerenter=mark.onclick=hover;
    }
  }
  map.onpointerleave=()=>{tip.hidden=true};
  ranking('countries',rows);
  const lost=rows.filter(r=>!world[r.name]).reduce((total,r)=>total+r[metric],0);
  show('unknown','未定位 '+fmt(lost)+' 个 IP · 悬停或点按查看');
  show('regionTotal',rows.filter(r=>r.name!=='XX'&&r[metric]).length+' 个地区');
  setOptions('metric','key',metric);
}
function drawTrend(){
  const items=data.timeline, chart=$('trend');
  chart.replaceChildren();
  show('period',items.length?'近 '+items.length+' 天':'暂无记录');
  if(!items.length)return;
  const top=Math.max(2,...items.map(d=>Math.max(d.visitors,d.gif+d.mp4,d.clicks)));
  const step=580/items.length;
  const x=i=>46+(i+.5)*step;
  const y=v=>168-v/top*146;
  const describe=d=>show('detail',short(d.day)+'　独立 IP '+fmt(d.visitors)+'　GIF '+fmt(d.gif)+'　MP4 '+fmt(d.mp4)+'　广告点击 '+fmt(d.clicks));
  for(const n of [0,Math.round(top/2),top]){
    svg('line',{x1:46,x2:628,y1:y(n),y2:y(n),stroke:'#e3ebf6'},chart);
    svg('text',{x:40,y:y(n)+4,'text-anchor':'end'},chart).textContent=fmt(n);
  }
  for(const [get,color] of [[d=>d.visitors,'#2869ed'],[d=>d.gif+d.mp4,'#15a596'],[d=>d.clicks,'#9455d9']]){
    const points=items.map((d,i)=>x(i)+','+y(get(d))).join(' ');
    svg('polyline',{points,fill:'none',stroke:color,'stroke-width':2.6,'stroke-linejoin':'round'},chart);
    if(items.length<=31)items.forEach((d,i)=>svg('circle',{cx:x(i),cy:y(get(d)),r:4,fill:color,stroke:'white'},chart));
  }
  items.forEach((d,i)=>{
    const area=svg('rect',{x:46+step*i,y:0,width:step,height:180,fill:'transparent'},chart);
    area.onpointerenter=area.onclick=()=>describe(d);
    if(i%Math.ceil(items.length/7)===0) svg('text',{x:x(i),y:194,'text-anchor':'middle'},chart).textContent=short(d.day);
  });
  describe(items.at(-1));
}
function records(){
  if(!data)return;
  const needle=$('filter').value.trim().toLowerCase();
  const body=document.querySelector('tbody');
  body.replaceChildren();
  for(const r of data.recent){
    const fields=[r.id,region(r.country),channels[r.source],date(r.first),date(r.last),r.clicked?'已点击':'—'];
    if(!fields.concat(r.country).join(' ').toLowerCase().includes(needle))continue;
    const row=node('tr');
    for(const text of fields)row.append(node('td',text));
    if(r.clicked)row.lastChild.className='active';
    body.append(row);
  }
  show('rows','显示 '+body.children.length+' 条 · 最多列出最近 100 个 IP · 编号为匿名摘要');
}
function render(){
  const d=data;
  const leaders=(d.topGifs||[]).map((gif,i)=>{
    const li=node('li'),img=node('img');
    img.alt='GIF #'+gif.seq;
    img.loading='lazy';
    img.src='/api/previews/'+gif.seq+'.gif';
    li.append(img,node('strong',(['🥇','🥈','🥉'][i]||('第 '+(i+1)+' 名'))+'　'+fmt(gif.downloads)+' 次'),
      node('small','#'+gif.seq+' · '+date(gif.lastDownload).slice(5)));
    return li;
  });
  $('gifLeaders').replaceChildren(...(leaders.length?leaders:[node('p','暂无公开 GIF')]));
  for(const id of ['visitors','downloads','todayClicks','adClicks']) show(id,fmt(d[id]));
  show('coverage',d.visitors>d.tracked?'含 '+fmt(d.visitors-d.tracked)+' 个历史未归因 IP':'按所选时段去重');
  show('gallery','GIF '+fmt(d.gif)+' · MP4 '+fmt(d.mp4)+' · 互存 '+fmt(d.gallery));
  show('clicks','按日相加 · 时段去重 '+fmt(d.clicks)+' 个 IP');
  show('rate',d.tracked?(d.clicks*100/d.tracked).toFixed(1)+'%':'—');
  show('updated','更新于 '+date(d.now)+' · 北京时间');
  show('start','来源和广告统计自 '+date(d.started)+' 开始。历史访问和下载只计入累计总数。广告点击率仅统计有来源记录的访客。');
  setOptions('ranges','days',d.range);
  ranking('sources',d.sources);
  drawMap();drawTrend();records();
  $('dashboard').hidden=$('logout').hidden=false;
}
async function refresh(range=data?.range??0){
  if(!token||pending)return;
  const auth=token;
  pending=$('refresh').disabled=true;
  message();
  try{
    const result=await api('report',{range});
    if(auth!==token)return;
    data=result;
    render();
    if(!world){
      world=await (await fetch('/world.json?v=1')).json();
      drawMap();
    }
  }catch(err){message(err.message)}
  finally{pending=$('refresh').disabled=false}
}
$('login').onsubmit=async event=>{
  event.preventDefault();
  const button=event.currentTarget.querySelector('button');
  button.disabled=true;
  try{
    const result=await api('login',{password:$('password').value.trim()});
    session(result.token);
    $('logout').hidden=false;
    await refresh(0);
  }catch(err){message(err.message)}
  finally{$('password').value='';button.disabled=false}
};
$('logout').onclick=async()=>{
  const request=api('logout');
  session('');message();
  try{await request}catch{message('本页已退出，服务端会话将在过期后失效。')}
};
$('refresh').onclick=()=>refresh();
$('filter').oninput=records;
for(const b of $('ranges').children)b.onclick=()=>refresh(Number(b.dataset.days));
for(const b of $('metric').children)b.onclick=()=>{metric=b.dataset.key;drawMap()};
$('export').onclick=()=>{
  if(!data)return;
  const rows=[
    ['日期（北京时间）','独立 IP','GIF 下载','MP4 下载','其中互存','广告点击（每日 IP 去重）'],
    ...data.timeline.map(r=>[new Date(r.day*86400000).toISOString().slice(0,10),r.visitors,r.gif,r.mp4,r.gallery,r.clicks]),
    [],['时段','访客 IP','下载总数','广告点击合计','时段点击 IP','可统计访客 IP'],
    [data.range?data.range+'天':'累计',data.visitors,data.downloads,data.adClicks,data.clicks,data.tracked],
    [],['国家或地区','访客 IP','点击 IP'],...data.countries.map(r=>[region(r.name),r.visitors,r.clicks]),
    [],['渠道','访客 IP','点击 IP'],...data.sources.map(r=>[channels[r.name],r.visitors,r.clicks])
  ];
  const csv=rows.map(row=>row.map(s=>'"'+String(s).replaceAll('"','""')+'"').join(',')).join('\r\n');
  const link=node('a');
  link.href=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));
  link.download='LoopDrop-'+date(data.now).slice(0,10)+'-'+(data.range||'all')+'.csv';
  link.click();setTimeout(()=>URL.revokeObjectURL(link.href),10000);
};
try{token=sessionStorage.getItem('loopdrop.admin')||''}catch{}
if(token){$('logout').hidden=false;refresh()}else session('');
// Refresh on the first tick after midnight, including when the tab becomes visible again.
function rollover(){
  if(data && token && date(data.now).slice(0,10)!==date(Date.now()).slice(0,10) && !document.hidden) refresh();
}
setInterval(rollover,30000);
document.addEventListener('visibilitychange',rollover);
