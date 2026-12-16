"use strict";

// Disconnected titles link to the same catalogue and source picker as Streaming.
function streamOffline(v, full=false, ep=null) {
  if (v.kind === kinds[2]) return "";
  const attrs = `data-local="${v.id}" data-show="${!!v.group}" data-ep="${ep ? ep.season+":"+ep.episode : ""}"`;
  return `<button class="${full ? "red":"offline-stream"}" data-online="play" ${attrs}>${icon("play")}Stream now</button>` +
    (full ? `<button data-online="find" ${attrs}>${icon("search")}Find torrent</button>` : "");
}

const streams = (() => {
  const page=$("#streamPage"), browse=$("#streamBrowse"), detailPage=$("#streamDetails"),
    query=$("#streamQuery"), type=$("#streamType"), hints=$("#streamHints"),
    results=$("#streamResults"), home=$("#streamHome"), genre=$("#streamGenre"),
    picker=$("#sourceDialog"), choices=$("#sourceList");
  const key = v=>v.iid+(v.episode ? ":"+v.season+":"+v.episode : "");
  const image = v=>v.episode && v.imdb?.id ? "/episode-art/"+v.imdb.id+".jpg" :
    v.art ? "/art/"+v.art : "/release-poster/"+v.iid+".jpg";
  const saved = v=>(state.streams||[]).find(s=>key(s)===key(v));
  const model = v=>({...v,remote:true,id:key(v),available:true,...progress(v)});
  function progress(v) {
    const s=saved(v);
    return s ? {position:s.position,duration:s.duration,finished:s.finished} : {};
  }
  function title(row,kind) {
    const series = kind==="series" || row.kind==="TV Series";
    const imdb={id:row.id,score:row.score,votes:row.votes};
    return model({iid:row.id,title:row.title,year:row.year||row.date?.slice(0,4),
      kind:series?kinds[1]:kinds[0],imdb,seriesImdb:series?imdb:null,art:row.art});
  }
  const cache=new Map(), cards=new Map(), charts=new Map();
  let queue=[], navigation=0, request=0, timer, selected=-1, matches=[], pickerId=0;
  function details(v) {
    if(!cache.has(v.iid)) cache.set(v.iid,api("stream-details",{item:v}).catch(err=>{
      cache.delete(v.iid);throw err;
    }));
    return cache.get(v.iid);
  }
  function episodes(v,data) {
    const guide=state.guides?.[v.iid] || [];
    const rows=new Map([...data.guide||[],...guide].map(e=>[e.season+":"+e.episode,e]));
    const parent=v.seriesImdb||v.imdb;
    return [...rows.values()].sort((a,b)=>a.season-b.season||a.episode-b.episode).map(e=>
      model({iid:v.iid,series:v.series||v.title,title:e.title||"Episode "+e.episode,
        seriesImdb:parent,kind:kinds[1],year:v.year,season:e.season,episode:e.episode,
        imdb:e.id?{id:e.id,score:e.score,votes:e.votes}:null,aired:e.aired}));
  }
  function tile(v,history=false) {
    cards.set(key(v),v);
    return `<article class="stream-card" data-stream="${esc(key(v))}">
      <button class="card" data-online="details">${cover(v,false)}<b>${esc(v.title)}</b><small>${esc(detail(v))}</small></button>
      <div class="quick-zone"><button class="quick-play" aria-label="Stream ${esc(v.title)}" data-online="play">${icon("play")}</button></div>
      ${rating(v)}<button class="cover-find" data-online="find" aria-label="Find torrent">${icon("search")}<span>Find this</span></button>
      <div class="card-tools">${history?'<button data-online="hide" aria-label="Remove from Continue watching">×</button>':""}<button data-online="sources" title="Choose source" aria-label="Choose source">${icon("sources")}</button></div>
    </article>`;
  }
  function rails(root,sections) {
    root.innerHTML=sections.map(([label,items,note,history])=>shelf(label,items.map(v=>tile(v,history)),{note})).join("");
    observeCards(root);
    root.querySelectorAll(".shelf").forEach(strip=>{
      const rail=strip.closest(".rail");
      strip.onscroll=()=>updateArrows(rail);
      railObserver.observe(strip);
      updateArrows(rail);
    });
  }
  genre.innerHTML=$("#releaseGenre").innerHTML;
  genre.onchange=async()=>{
    const name=genre.value, box=$("#streamGenres");
    box.textContent="Loading "+name+"…";
    try {
      const data=await api("release-browse",{genre:name});
      if(name!==genre.value) return;
      rails(box,["movie","series"].map(k=>[name+(k==="movie"?" movies":" TV series"),data[k].map(v=>title(v,k)),"Popular picks · sorted by IMDb rating"]));
    } catch(err) {if(name===genre.value) box.textContent=err.message;}
  };
  function render() {
    const id=++navigation, current=history.state?.streamTitle;
    browse.hidden=!!current;
    detailPage.hidden=!current;
    if(current) return showDetails(current,id);
    const d=state.discovery||{}, trending=d.trending?.entries||[];
    const rows=[
      ["Continue watching",(state.streams||[]).filter(v=>canResume(v)&&!v.hidden).map(model),"Streaming history",true],
      ["Trending movies",trending.filter(v=>v.kind==="Movie").map(v=>title(v,"movie")),d.trending?.source],
      ["Trending TV series",trending.filter(v=>v.kind==="TV Series").map(v=>title(v,"series")),d.trending?.source],
      ["Top movies",(d.movies?.entries||[]).map(v=>title(v,"movie")),d.movies?.source],
      ["Top TV series",(d.series?.entries||[]).map(v=>title(v,"series")),d.series?.source],
      ["Recently released",(d.recent?.entries||[]).map(v=>title(v)),d.recent?.source]
    ];
    function draw() {
      for(const [i,kind] of [[1,"movie"],[2,"series"]]) {
        const chart=charts.get(kind);
        if(!rows[i][1].length && chart?.entries) rows[i]=[rows[i][0],chart.entries.map(v=>title(v,kind)),chart.source];
      }
      rails($("#streamRails"),rows);
    }
    draw();
    for(const [i,kind] of [[1,"movie"],[2,"series"]]) {
      if(rows[i][1].length || charts.get(kind)?.entries) continue;
      if(!charts.has(kind)) charts.set(kind,api("stream-chart",{kind}));
      charts.get(kind).then(data=>{
        charts.set(kind,data);
        if(id===navigation&&!page.hidden) draw();
      }).catch(()=>charts.delete(kind));
    }
    if(!$("#streamGenres").childElementCount) genre.onchange();
    else observeCards($("#streamGenres"));
    observeCards(results);
  }
  async function showDetails(v,id) {
    const parent=tv(v)&&v.episode?model({iid:v.iid,imdb:v.seriesImdb,seriesImdb:v.seriesImdb,title:v.series,year:v.year,kind:v.kind}):model(v);
    cards.set(parent.id,parent);
    detailPage.innerHTML=`<button class="plain" data-online="back">← Back</button>
      <section class="stream-feature" data-stream="${parent.id}"><img alt="" src="${esc(image(parent))}">
      <div><div class="eyebrow">${esc(detail(parent))}</div><h1>${esc(parent.title)}</h1>${rating(parent)}
      <div class="actions"><button class="red" data-online="play">${icon("play")}Play</button>
      <button data-online="sources">${icon("sources")}Choose source</button><button data-online="find">${icon("search")}Find torrent</button></div>
      <div class="stream-story">Loading details…</div></div></section><div id="onlineEpisodes"></div>`;
    motion.rise(detailPage,12);
    // Warm only the release listing. Peer connections start on Play.
    if(!tv(v)||v.episode) sourceRows(v).catch(()=>{});
    if(v.episode) {
      detailPage.querySelector(".stream-feature").dataset.stream=v.id;
      cards.set(v.id,v);
    }
    const data=await details(parent).catch(()=>({}));
    if(id!==navigation || page.hidden) return;
    const list=tv(v)?episodes(parent,data):[];

    const resume=canResume(v);
    detailPage.querySelector("[data-online=play]").innerHTML=icon("play")+
      (resume?"Resume · "+timeLabel(v.position):"Play")+(v.episode?" · "+episode(v):"");
    const meta=[data.date,data.runtime && data.runtime+" min",...(data.genres||[]),list.length && list.length+" episodes"].filter(Boolean);
    detailPage.querySelector(".stream-story").innerHTML=`<small>${esc(meta.join(" · "))}</small>
      <p>${esc(data.overview||"No synopsis available.")}</p>
      ${[["Directed by",data.directors],["Created by",data.creators],["Starring",data.cast]].map(([name,people])=>people?.length?`<p><strong>${name}</strong> ${esc(people.join(", "))}</p>`:"").join("")}
      <div class="actions">${trailerLinks(data)}</div>`;
    if(!tv(v)) return;
    const box=$("#onlineEpisodes");
    if(!list.length) {box.textContent="Episode guide unavailable. Please try again later.";return;}
    const seasons=[...new Set(list.map(e=>e.season))];
    function choose(sn) {
      const current=list.filter(e=>e.season===sn);
      box.innerHTML=`<div class="seasons">${seasons.map(n=>`<button class="${n===sn?"active":""}" data-sn="${n}">Season ${n}<small>${list.filter(e=>e.season===n).length} episodes</small></button>`).join("")}</div>
      <div class="grid wide episode-grid" data-entering="true">${current.map(e=>tile(e)).join("")}</div>`;
      box.querySelectorAll("[data-sn]").forEach(b=>b.onclick=()=>choose(+b.dataset.sn));
      observeCards(box);
    }
    choose(seasons.includes(v.season)?v.season:seasons[0]);
  }
  function navigate(v) {
    history.replaceState({...history.state,...librarySnapshot()},"");
    history.pushState({category:"Streaming",streamTitle:v},"","#stream-"+key(v));
    category="Streaming";selection=season=null;series="";
    changePage(()=>{window.scrollTo(0,0);window.render();});
  }
  function hideHints() {
    hints.hidden=true; selected=-1;
    query.setAttribute("aria-expanded","false");
    query.removeAttribute("aria-activedescendant");
  }
  async function search(all) {
    const q=query.value.trim(), n=++request;
    hideHints();
    home.hidden=false;
    results.hidden=!all||!q;
    home.hidden=!results.hidden;
    if(!q) return;
    if(all) results.textContent="Searching…";
    const kinds=type.value==="all"?["movie","series"]:[type.value];
    const lists=await Promise.allSettled(kinds.map(kind=>api(all?"release-search":"stream-hints",{query:q,kind})));
    if(n!==request||page.hidden||browse.hidden) return;
    matches=lists.flatMap((result,i)=>(result.value?.titles||[]).slice(0,all?40:5).map(v=>title(v,kinds[i])))
      .sort((a,b)=>Number(norm(b.title)===norm(q))-Number(norm(a.title)===norm(q))||(b.imdb.votes||0)-(a.imdb.votes||0));
    if(all) {
      results.innerHTML=matches.length?`<div class="grid">${matches.map(v=>tile(v)).join("")}</div>`:
        lists.every(r=>r.status==="rejected")?"Search unavailable. Try again later.":"No matching titles.";
      observeCards(results);return;
    }
    if(document.activeElement!==query || !matches.length) return;
    hints.innerHTML=matches.slice(0,8).map((v,i)=>`<button type="button" role="option" id="streamHint${i}" data-choice="${i}"><img alt="" src="${image(v)}"><span>${esc(v.title)}<small>${esc(detail(v))}</small></span><b>IMDb ${v.imdb.score?.toFixed(1)||"—"}</b></button>`).join("");
    hints.hidden=false;query.setAttribute("aria-expanded","true");
    motion.rise(hints,6);
  }
  query.oninput=()=>{
    request++; clearTimeout(timer); hideHints();
    if(!query.value.trim()) return search(false);
    timer=setTimeout(()=>search(false),320);
  };
  type.onchange=()=>search(true);
  $("#streamSearch").onsubmit=e=>{e.preventDefault();clearTimeout(timer);search(true);};
  hints.onclick=e=>{
    const b=e.target.closest("[data-choice]");
    if(b) {hideHints();navigate(matches[b.dataset.choice]);}
  };
  query.onkeydown=e=>{
    if(hints.hidden) return;
    if(e.key==="Escape"){e.preventDefault();hideHints();return;}
    if(e.key==="Enter"&&selected>=0){e.preventDefault();hints.children[selected].click();return;}
    if(!["ArrowUp","ArrowDown"].includes(e.key)) return;
    e.preventDefault();
    const count=hints.children.length;
    selected=selected<0?(e.key==="ArrowDown"?0:count-1):(selected+(e.key==="ArrowDown"?1:-1)+count)%count;
    [...hints.children].forEach((b,i)=>b.setAttribute("aria-selected",i===selected));
    query.setAttribute("aria-activedescendant",hints.children[selected].id);
    hints.children[selected].scrollIntoView({block:"nearest"});
  };
  document.addEventListener("pointerdown",e=>{if(!e.target.closest("#streamSearch")) hideHints();});


  function fromLibrary(b) {
    const local=item(b.dataset.local), series=tv(local), group=b.dataset.show==="true";
    const imdb=series?local.seriesImdb:local.imdb;
    const v=title({id:imdb?.id,title:series?local.series:local.title,year:local.year,...imdb},series?"series":"movie");
    if(!series || group&&!b.dataset.ep) return v;
    const [sn,en]=b.dataset.ep?b.dataset.ep.split(":").map(Number):[local.season,local.episode];
    const ep=episodeGuide(local).find(e=>e.season===sn&&e.episode===en);
    return model({...v,series:local.series,season:sn,episode:en,title:ep?.title||local.title,imdb:ep||local.imdb});
  }
  function find(v) {
    if(tv(v)&&v.episode&&v.iid) return findEpisode(v,v.season+":"+v.episode);
    history.replaceState({...history.state,...librarySnapshot()},"");
    history.pushState({category:"Find torrents"},"","#find-torrents");
    category="Find torrents";selection=season=null;series="";
    releaseKind.value=tv(v)?"series":"movie";
    releaseQuery.value=v.series||v.title;
    window.render(); window.scrollTo(0,0);
    return searchReleases(v.iid?{...v.imdb,id:v.iid,title:v.title,year:v.year}:undefined);
  }
  const listings = new Map();
  function sourceRows(v) {
    const id=key(v), now=Date.now(), cached=listings.get(id);
    if(cached && cached.until>now) return cached.promise;
    const promise=api("stream-sources",{item:v}).then(({choices})=>{
      if(!choices.length) listings.delete(id);
      return choices;
    }).catch(err=>{listings.delete(id);throw err;});
    listings.set(id,{promise,until:now+60000});
    if(listings.size>24) listings.delete(listings.keys().next().value);
    return promise;
  }
  async function resolveTitle(v) {
    if(v.iid) return v;
    const kind=tv(v)?"series":"movie";
    const data=await api("release-search",{kind,query:v.series||v.title});
    const hit=data.titles.find(t=>norm(t.title)===norm(v.series||v.title)&&(!v.year||String(t.year).startsWith(v.year)));
    if(!hit) throw Error("No exact match. Use Streaming search to select this title.");
    return model({...v,iid:hit.id,[tv(v)?"seriesImdb":"imdb"]:hit});
  }
  function sourceLabel(r) {
    return [r.quality,r.provider,r.size,r.seeds!=null?r.seeds+" seeds":"Seeds unknown",r.peers!=null?r.peers+" peers":""].filter(Boolean).join(" · ");
  }
  async function choose(v,trigger,manual=false) {
    const n=++pickerId;
    if(manual) {
      $("#sourceTitle").textContent=v.title;
      choices.textContent="Checking sources…";
      picker.showModal();
    }
    try {
      v=await resolveTitle(v);
      if(tv(v)) {
        if(!v.episode) {
          const list=episodes(v,await details(v).catch(()=>({})));
          const last=state.streams?.find(e=>e.iid===v.iid&&canResume(e));
          v=list.find(e=>last&&key(e)===key(last))||list[0];
          if(!v) throw Error("No episodes found. Try again later.");
          queue=list;
        } else if(!manual||!queue.some(e=>e.id===v.id)) {
          queue=[v];
          details(v).then(data=>{
            const list=episodes(v,data);
            if(n===pickerId&&list.some(e=>e.id===v.id)) queue=list;
          }).catch(()=>{});
        }
      } else {
        queue=[v,...[...cards.values()].filter(e=>!tv(e)&&e.id!==v.id).slice(0,24)];
      }
      if(n!==pickerId) return;
      if(!manual) return window.reelPlayer.open(v,trigger);
      if(!picker.open) return;
      $("#sourceTitle").textContent=tv(v)?v.series+" · "+episode(v)+" · "+v.title:v.title;
      const rows=await sourceRows(v);
      if(n!==pickerId||!picker.open) return;
      if(!rows.length) throw Error("No streaming sources found. Try another title or check again later.");
      function play(i) {
        picker.close();
        return window.reelPlayer.open({...v,source:rows[i]},trigger);
      }
      choices.innerHTML=rows.map((r,i)=>`<button data-source="${i}" class="${i?"":"red"}">${icon("play")}<span>${i?"":"Best available · "}${esc(sourceLabel(r))}<small>${esc([r.name,r.detail].filter(Boolean).join(" · "))}</small></span></button>`).join("");
      choices.querySelectorAll("button").forEach((b,i)=>b.onclick=()=>play(i));
    } catch(err) {if(n===pickerId) {if(manual) choices.textContent=err.message; else toast(err.message);}}
  }
  picker.addEventListener("close",()=>{pickerId++;});
  document.addEventListener("click",async e=>{
    const b=e.target.closest("[data-online]");
    if(!b) return;
    try {
      const act=b.dataset.online;
      if(act==="back") return history.back();
      const v=b.dataset.discovery ? discoveryItem(b.closest("article").querySelector(".catalog-card")) :
        b.dataset.local?fromLibrary(b):cards.get(b.closest("[data-stream]").dataset.stream);
      if(act==="find") return await find(v);
      if(act==="details" || b.matches(".offline-stream,[data-local][data-online=play]")) return navigate(await resolveTitle(v));
      if(act==="hide") {await api("stream-hide",{item:v});return load(true);}
      await choose(v,b,act==="sources");
    } catch(err){toast(err.message);}
  });
  function discoveryItem(card) {
    const iid=card.href.match(/tt\d+/)?.[0];
    const entry=Object.values(state.discovery||{}).flatMap(row=>row.entries).find(v=>v.id===iid);
    return entry && title(entry);
  }
  document.addEventListener("click",e=>{
    const poster=e.target.closest(".catalog-card");
    if(!poster) return;
    const v=discoveryItem(poster);
    if(!v) return;
    e.preventDefault();
    const local=localCover(poster);
    if(local) run("title",local.id,null,!!local.group,poster);
    else navigate(v);
  });
  return {render,image,choose,sourceRows,queue:()=>queue,sourceLabel,details,lookup:card=>cards.get(card.closest("[data-stream]").dataset.stream)};
})();
