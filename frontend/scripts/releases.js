"use strict";
const releaseResults = $("#releaseResults"), releaseStatus = $("#releaseStatus");
let releaseRequest = 0;
window.addEventListener("popstate", () => {
  category = location.hash === "#find-torrents" ? "Find torrents" : history.state?.category || "Home";
  selection = history.state?.selection || null;
  series = history.state?.series || "";
  season = history.state?.season ?? null;
  search.value = "";
  hide();
  render();
  window.scrollTo(0,history.state?.y || 0);
});
const releaseQuery = $("#releaseQuery"), releaseKind = $("#releaseKind"), hints = $("#releaseHints");
let hintTimer, hintIndex = -1, genreRequest = 0;
function releaseShelves(container, sections) {
  for (const old of container.querySelectorAll(".shelf")) railObserver.unobserve(old);
  container.replaceChildren();
  for (const [heading, kind, entries] of sections) {
    const cards = entries.map(v => {
      const poster = v.art ? "/art/" + v.art : "/release-poster/" + v.id + ".jpg";
      return `<article><button class="card"><span class="poster"><img loading="lazy" alt="" src="${esc(poster)}"></span><b>${esc(v.title)}</b><small>${esc(v.year || v.date?.slice(0,4))}</small></button>${rating({title:v.title,imdb:v})}</article>`;
    });
    if (!cards.length) continue;
    container.insertAdjacentHTML("beforeend", shelf(heading, cards));
    const rail = container.lastElementChild, strip = rail.querySelector(".shelf");
    strip.querySelectorAll(".card").forEach((card, i) => {
      card.onclick = () => chooseRelease(entries[i], kind);
    });
    strip.onscroll = () => updateArrows(rail);
    railObserver.observe(strip);
    updateArrows(rail);
  }
}
async function showGenre() {
  const request = ++genreRequest, genre = $("#releaseGenre").value, target = $("#genreCharts");
  target.textContent = "Loading titles…";
  try {
    const data = await api("release-browse", {genre});
    if (request !== genreRequest) return;
    releaseShelves(target, [[`Top ${genre} movies`, "movie", data.movie], [`Top ${genre} TV series`, "series", data.series]]);
  } catch (e) {
    if (request === genreRequest) releaseRetry(target, e.message, showGenre);
  }
}
$("#releaseGenre").onchange = showGenre;
function browseReleases() {
  $("#releaseBrowse").hidden = false;
  releaseStatus.textContent = "";
  releaseResults.replaceChildren();
  const charts = state.discovery || {}, trending = charts.trending?.entries || [];
  releaseShelves($("#releaseCharts"), [
    ["Trending movies", "movie", trending.filter(v => v.kind === "Movie")],
    ["Trending TV series", "series", trending.filter(v => v.kind === "TV Series")],
    ["Top movies", "movie", charts.movies?.entries || []],
    ["Top TV series", "series", charts.series?.entries || []],
  ]);
  if (!genreRequest) showGenre();
  else $("#genreCharts").querySelectorAll(".shelf").forEach(strip => railObserver.observe(strip));
}
function hideHints() {
  clearTimeout(hintTimer);
  hintIndex = -1;
  hints.hidden = true;
  releaseQuery.setAttribute("aria-expanded","false");
  releaseQuery.removeAttribute("aria-activedescendant");
}
function chooseRelease(title, kind) {
  releaseKind.value = kind;
  releaseQuery.value = title.title;
  searchReleases(title);
  $("#releaseForm").scrollIntoView({block:"start"});
}
releaseQuery.oninput = () => {
  const request = ++releaseRequest, query = releaseQuery.value.trim(), kind = releaseKind.value;
  hideHints();
  if (!query) return browseReleases();
  if (query.length < 2) return;
  hintTimer = setTimeout(async () => {
    try {
      const {titles} = await api("release-hints", {kind, query});
      if (request !== releaseRequest || document.activeElement !== releaseQuery) return;
      hints.replaceChildren();
      titles.forEach((title,i) => {
        const option = document.createElement("button");
        option.type = "button";
        option.id = "releaseHint" + i;
        option.setAttribute("role","option");
        option.innerHTML = `<img alt="" src="/release-poster/${esc(title.id)}.jpg"><span>${esc(title.title)}</span><small>${esc(title.year)}</small>`;
        option.onclick = () => chooseRelease(title, kind);
        hints.append(option);
      });
      hints.hidden = !titles.length;
      releaseQuery.setAttribute("aria-expanded", String(!hints.hidden));
    } catch { if (request === releaseRequest) hideHints(); }
  }, 300);
};
releaseQuery.onkeydown = e => {
  if (hints.hidden) return;
  if (e.key === "Escape") { e.preventDefault(); hideHints(); return; }
  if (e.key === "Enter" && hintIndex >= 0) { e.preventDefault(); hints.children[hintIndex].click(); return; }
  if (!["ArrowUp","ArrowDown"].includes(e.key)) return;
  e.preventDefault();
  const count = hints.children.length;
  hintIndex = hintIndex < 0 ? (e.key === "ArrowDown" ? 0 : count-1) : (hintIndex + (e.key === "ArrowDown" ? 1 : -1) + count) % count;
  [...hints.children].forEach((el,i) => el.setAttribute("aria-selected",String(i === hintIndex)));
  releaseQuery.setAttribute("aria-activedescendant",hints.children[hintIndex].id);
  hints.children[hintIndex].scrollIntoView({block:"nearest"});
};
document.addEventListener("pointerdown", e => { if (!e.target.closest(".release-input")) hideHints(); });
releaseKind.onchange = () => {
  hideHints();
  releaseRequest++;
  releaseResults.replaceChildren();
  releaseStatus.textContent = "";
  if ($("#releaseQuery").value.trim()) $("#releaseForm").requestSubmit();
};
$("#releaseForm").onsubmit = (event) => {
  event.preventDefault();
  searchReleases();
};
async function searchReleases(chosen) {
  hideHints();
  const request = ++releaseRequest, kind = $("#releaseKind").value;
  if (!releaseQuery.value.trim()) return browseReleases();
  $("#releaseBrowse").hidden = true;
  releaseResults.replaceChildren();
  releaseStatus.textContent = "Searching titles…";
  try {
    let titles;
    if (chosen && chosen.score != null) titles = [chosen];
    else {
      const data = await api("release-search", {kind, query: releaseQuery.value});
      titles = chosen ? [data.titles.find(t => t.id === chosen.id) || chosen] : data.titles;
    }
    if (request !== releaseRequest) return;
    releaseStatus.textContent = titles.length ? `${titles.length} matching ${titles.length === 1 ? "title" : "titles"}` : "No matching titles.";
    for (const title of titles) {
      const row = document.createElement("article");
      row.className = "release-title";
      row.innerHTML = `<div class="release-cover"><img loading="lazy" alt="" src="/release-poster/${esc(title.id)}.jpg"></div>
        <div class="release-meta"><h3>${esc(title.title)}</h3><small>${esc(title.year)} · ${kind === "series" ? "TV series" : "Movie"}</small>
        ${rating({title:title.title, imdb:title})}</div>
        <div class="release-choices"><div class="release-controls"><button type="button" class="expand-releases" aria-expanded="false">Show releases</button></div><div class="release-content" hidden></div></div>`;
      const img = row.querySelector("img");
      img.onerror = () => { img.replaceWith(document.createTextNode(title.title)); };
      const expand = row.querySelector(".expand-releases"), content = row.querySelector(".release-content");
      expand.onclick = () => {
        content.hidden = !content.hidden;
        for (const select of expand.parentElement.querySelectorAll("select")) select.hidden = content.hidden;
        expand.setAttribute("aria-expanded", String(!content.hidden));
        expand.textContent = content.hidden ? "Show releases" : "Hide releases";
        if (!content.hidden && !content.childElementCount) releaseChoices(content, kind, title.id);
        else if (!content.hidden) content.resumeScan?.();
      };
      releaseResults.append(row);
      if (title === titles[0]) expand.click();
    }
  } catch (e) { if (request === releaseRequest) releaseStatus.textContent = e.message; }
};
const languageNames = new Intl.DisplayNames(["en"], {type:"language"});
const flagLanguages = {
  GB:"en", US:"en", AU:"en", CA:"en", FR:"fr", SA:"ar", AE:"ar", EG:"ar", MA:"ar",
  ES:"es", MX:"es", AR:"es", BR:"pt", PT:"pt", IN:"hi", JP:"ja", KR:"ko", CN:"zh",
  TW:"zh", CZ:"cs", UA:"uk", GR:"el", SE:"sv", DK:"da", IL:"he", VN:"vi", PK:"ur",
  DE:"de", RU:"ru", IT:"it", NL:"nl", TR:"tr", PL:"pl", FI:"fi", TH:"th", ID:"id",
  RO:"ro", HU:"hu", BD:"bn", IR:"fa", BG:"bg", NO:"no", RS:"sr", HR:"hr"
};
function releaseLanguages(r) {
  const found = new Set();
  if (r.language) found.add(r.language);
  const text = r.name + " " + r.detail;
  for (const flag of text.match(/\p{Regional_Indicator}{2}/gu) || []) {
    const region = [...flag].map(c => String.fromCharCode(c.codePointAt(0)-127397)).join("");
    if (flagLanguages[region]) found.add(languageNames.of(flagLanguages[region]));
  }
  const aliases = {eng:"English",fra:"French",fre:"French",ara:"Arabic",spa:"Spanish",ita:"Italian",ger:"German",deu:"German",rus:"Russian",hin:"Hindi",jpn:"Japanese",kor:"Korean",por:"Portuguese"};
  const name = r.name.split(/\b(?:subtitles?|subs?|vostfr)\b/i)[0];
  for (const word of name.toLowerCase().split(/[^a-z]+/)) {
    if (Object.hasOwn(aliases,word)) found.add(aliases[word]);
    if (/^(english|french|arabic|spanish|italian|german|russian|hindi|japanese|korean|portuguese|chinese|tamil|telugu|turkish|polish|dutch)$/.test(word))
      found.add(word[0].toUpperCase()+word.slice(1));
  }
  return found.size ? [...found] : ["Unlisted"];
}
function sizeBytes(r) {
  if (r.bytes) return Number(r.bytes);
  const match = r.size?.match(/([\d.]+)\s*([kmgt]?)i?b/i);
  return match ? Number(match[1])*1024**" KMGT".indexOf(match[2].toUpperCase() || " ") : 0;
}
function displaySize(bytes) {
  if (!bytes) return "0 B";
  const n = Math.min(4,Math.floor(Math.log(bytes)/Math.log(1024)));
  return (bytes/1024**n).toLocaleString(undefined,{maximumFractionDigits:2})+" "+["B","KiB","MiB","GiB","TiB"][n];
}
function prepareRelease(r) {
  const quality = (r.quality + " " + r.name).match(/\b(720|1080|2160)p?|\b4k\b/i);
  r.resolution = quality ? quality[1] || "2160" : "other";
  r.languages = releaseLanguages(r);
  r.bytes = sizeBytes(r);
  return r;
}
let infoRequest = 0;
async function inspectRelease(r) {
  const request = ++infoRequest;
  const modal = $("#releaseInfo"), list = $("#releaseFiles");
  const text = r.name+" "+(r.trackTags || r.detail);
  const audio = text.match(/\b(?:DDP|DD\+?|E-?AC-?3|AC-?3|AAC|FLAC|DTS(?:-HD)?|TrueHD|Atmos|Opus|MP3)(?:[ ._-]?[257]\.[01])?|\b[257]\.[01]\b/gi) || [];
  if (r.audio) audio.push(r.audio+" channels");
  const subtitles = text.match(/\b(?:MULTI[ .-]?SUBS?|VOSTFR|SUBS?(?:TITLES?)?|SDH|SRT|PGS|ASS)\b(?:\s*\([^)]+\))?/gi) || [];
  $("#releaseSummary").innerHTML = '<p>'+esc(r.name)+'</p><dl>'+
    [["Quality",r.quality],["Release languages",r.languages.join(", ")],["Audio tags",[...new Set(audio)].join(" · ") || "Unlisted"],
     ["Subtitle tags",[...new Set(subtitles)].join(" · ") || "Unlisted"],["Source",r.provider],["Info hash",r.hash]]
    .map(([key,value])=>'<dt>'+key+'</dt><dd>'+esc(value)+'</dd>').join("")+'</dl><small>Tags come from the release listing. Embedded audio and subtitle tracks may vary.</small>';
  list.textContent = "Checking the torrent file list…";
  modal.showModal();
  try {
    const data = await api("release-files",{hash:r.hash});
    if (request !== infoRequest || !modal.open) return;
    list.innerHTML = '<h3>'+data.files.length+' files · '+displaySize(data.bytes)+'</h3>';
    for (const [index,file] of data.files.entries()) {
      const row = document.createElement("div");
      const tags = [];
      if (index === r.index) tags.push("Selected episode");
      if (/\.(srt|vtt|ass|ssa|sub|sup|idx|smi)$/i.test(file.name)) tags.push("Subtitle");
      if (/\.(aac|flac|ac3|dts|mka|mp3|wav|opus)$/i.test(file.name)) tags.push("Audio");
      row.innerHTML = '<span>'+esc(file.name)+'<small>'+tags.join(" · ")+'</small></span><b>'+displaySize(file.bytes)+'</b>';
      list.append(row);
    }
  } catch (error) {
    if (request === infoRequest) list.textContent = error.message;
  }
}
function seasonPacks(groups) {
  if (!groups.length || groups.some(g => !g.releases?.length)) return [];
  const byHash = new Map();
  for (const group of groups) {
    for (const r of group.releases) {
      const key = r.hash.toLowerCase();
      if (!byHash.has(key)) byHash.set(key,new Map());
      byHash.get(key).set(group.ep.episode,r);
    }
  }
  const packs = [];
  for (const entries of byHash.values()) {
    if (entries.size !== groups.length) continue;
    const files = [...entries.values()], first = files[0];
    if (files.length === 1 && !/pack|complete series/i.test(first.scope)) continue;
    const bytes = files.every(r=>r.bytes) ? files.reduce((sum,r)=>sum+r.bytes,0) : 0;
    packs.push({...first, index:null, fullSeason:true, bytes, size:bytes ? "≈ "+displaySize(bytes) : null,
      trackTags:first.detail,detail:"",scope:"Season "+groups[0].ep.season+" · All "+files.length+" listed episodes"});
  }
  return packs;
}
async function releaseChoices(content, kind, id) {
  const tv = kind === "series", controls = content.previousElementSibling;
  const status = document.createElement("p");
  status.textContent = "Checking releases…";
  content.replaceChildren(status);
  try {
    const episodes = tv ? (await api("release-episodes",{id})).episodes.filter(ep=>ep.season>0 && ep.episode>0) : [{season:1,episode:1}];
    if (!content.isConnected) return;
    if (!episodes.length) {status.textContent="No regular episodes listed.";return;}
    const filters = document.createElement("div");
    filters.className = "release-filters";
    content.prepend(filters);
    function selector(parent,label,choices) {
      const el = document.createElement("select");
      el.setAttribute("aria-label",label);
      for (const [value,name] of choices) el.add(new Option(name,value));
      parent.append(el);
      return el;
    }
    const season = selector(controls,"Season",[["","All seasons"]]);
    const episode = selector(controls,"Episode",[["","All episodes"]]);
    if (!tv) {season.remove();episode.remove();}
    season.hidden = episode.hidden = content.hidden;
    const quality = selector(filters,"Quality",[["","All qualities"],["720","720p"],["1080","1080p"],["2160","2160p / 4K"]]);
    const language = selector(filters,"Language",[["","All languages"]]);
    const sort = selector(filters,"Sort releases",[["seeds","Most seeds"],["large","Largest first"],["small","Smallest first"]]);
    const packs = document.createElement("label");
    packs.innerHTML = '<input type="checkbox"> Full season packs only';
    if (tv) filters.append(packs);
    const onlyPacks = packs.firstElementChild;
    const packRows = document.createElement("div");
    content.append(packRows);
    const seasons = new Map(), languages = new Set();
    const groups = episodes.map(ep=>{
      const key = tv ? ep.season+":"+ep.episode : "";
      const label = "S"+String(ep.season).padStart(2,"0")+" E"+String(ep.episode).padStart(2,"0")+" · "+(ep.title || "Episode "+ep.episode);
      const group = document.createElement(tv ? "details" : "div"), body = document.createElement("div");
      if (tv) group.innerHTML = "<summary>"+esc(label)+"<small>Checking…</small></summary>";
      group.append(body);
      content.append(group);
      const item = {ep,key,label,group,body};
      if (!seasons.has(ep.season)) {
        seasons.set(ep.season,[]);
        season.add(new Option("Season "+ep.season,ep.season));
      }
      seasons.get(ep.season).push(item);
      group.ontoggle = () => {if(group.open) {check(item);paintItem(item);}};
      return item;
    });
    function matches(r) {
      return (!quality.value || r.resolution === quality.value) && (!language.value || r.languages.includes(language.value));
    }
    function ordered(items) {
      return items.filter(matches).sort((a,b)=>{
        if (sort.value==="seeds") return (b.seeds ?? -1)-(a.seeds ?? -1);
        if (!a.bytes || !b.bytes) return Number(!a.bytes)-Number(!b.bytes);
        return sort.value==="large" ? b.bytes-a.bytes : a.bytes-b.bytes;
      });
    }
    function paintItem(item) {
      const selected = (!season.value || +season.value===item.ep.season) && (!episode.value || episode.value===item.key);
      const list = item.releases?.filter(matches);
      item.group.hidden = onlyPacks.checked || !selected || (list?.length===0 && !item.notice);
      if (item.group.hidden || !list) return;
      if (tv) item.group.querySelector("small").textContent = list.length ? list.length+(list.length===1 ? " release" : " releases") : "Retry";
      if (tv && !item.group.open) return;
      renderOptions(item.body,kind,ordered(list));
      if (item.notice) {
        const retry = document.createElement("div");
        item.body.append(retry);
        releaseRetry(retry,item.notice,()=>{item.pending=null;item.releases=null;check(item);});
      }
    }
    function refresh() {
      const selected = groups.filter(g=>!season.value || g.ep.season===+season.value);
      const pending = selected.filter(g=>!g.releases).length;
      if (onlyPacks.checked) {
        const all = [...seasons.values()].filter(items=>!season.value || items[0].ep.season===+season.value);
        const list = ordered(all.flatMap(seasonPacks));
        renderOptions(packRows,kind,list);
        status.textContent = pending ? "Checking season coverage · "+pending+" episodes left" :
          list.length ? list.length+" full season packs" : "No full season packs match these filters.";
      } else {
        const visible = selected.filter(g=>!g.group.hidden);
        status.textContent = visible.length ? "" : "No releases match these filters.";
        if (tv && visible.length && !visible.some(g=>g.group.open)) visible[0].group.open=true;
      }
      if (tv) {
        for (const option of episode.options) {
          if (!option.value) continue;
          const item = byKey.get(option.value);
          option.hidden = item.releases?.length===0 && !item.notice;
        }
        for (const option of season.options) {
          if (option.value) option.hidden = seasons.get(+option.value).every(g=>g.releases?.length===0 && !g.notice);
        }
      }
    }
    const byKey = new Map(groups.map(g=>[g.key,g]));
    async function loadGroup(item) {
      try {
        const result = await api("release-options",{kind,id,episode:item.key});
        item.releases = result.releases.map(prepareRelease);
        item.notice = result.notice;
        const old = languages.size;
        for (const r of item.releases) for (const lang of r.languages) languages.add(lang);
        if (old !== languages.size) {
          const current = language.value;
          language.replaceChildren(new Option("All languages",""));
          for (const lang of [...languages].sort()) language.add(new Option(lang,lang));
          language.value = current;
        }
      } catch (e) {item.releases=[];item.notice=e.message;}
      if (!content.isConnected) return;
      paintItem(item);
      refresh();
    }
    function check(item) {
      if (!item.pending) item.pending=loadGroup(item);
      return item.pending;
    }
    let generation=0;
    function filter() {
      const run=++generation;
      episode.disabled=onlyPacks.checked;
      packRows.hidden=!onlyPacks.checked;
      for (const item of groups) paintItem(item);
      refresh();
      const queue=groups.filter(g=>!season.value || g.ep.season===+season.value);
      let cursor=0;
      async function scan() {
        while (run===generation && cursor<queue.length && content.isConnected && !content.hidden && category==="Find torrents")
          await check(queue[cursor++]);
      }
      for(let i=0;i<3;i++) scan();
    }
    season.onchange=()=>{
      episode.replaceChildren(new Option("All episodes",""));
      for (const g of groups) if (!season.value || g.ep.season===+season.value) episode.add(new Option(g.label,g.key));
      filter();
    };
    for (const el of [episode,quality,language,sort,onlyPacks]) el.onchange=filter;
    content.resumeScan=filter;
    season.onchange();
  } catch (e) { releaseRetry(status,e.message,()=>releaseChoices(content,kind,id)); }
}
function releaseRetry(rows, message, retry) {
  rows.textContent = message + " ";
  const button = document.createElement("button");
  button.textContent = "Retry";
  button.onclick = retry;
  rows.append(button);
}
function renderOptions(rows,kind,releases) {
    rows.replaceChildren();
    const total = releases.length;
    const overflow = document.createElement("div");
    overflow.hidden = true;
    const limit = kind === "series" ? 4 : 10;
    for (const [position,release] of releases.entries()) {
      const entry = document.createElement("section");
      entry.className = "release-option";
      const stamp = release.uploaded;
      const uploaded = Number(stamp) > 0 ? new Date(Number(stamp)*1000).toLocaleDateString() : String(stamp || "").slice(0,10);
      const facts = [[kind === "series" ? "File size" : "Size",release.size],["Language",release.languages.join(", ")],["Seeds",release.seeds],["Peers",release.peers],["Uploaded",uploaded]];
      const pack = release.scope && /pack|complete series|multiple episodes/i.test(release.scope);
      entry.innerHTML = `<div><strong>${esc(release.quality)} · ${esc(release.provider)}</strong>
        <div class="release-name">${esc(release.name)}</div>${release.scope ? `<div class="release-scope">${esc(release.scope)}</div>` : ""}
        <dl>${facts.map(([k,v]) => `<div><dt>${k}</dt><dd>${esc(v === null || v === undefined || v === "" ? "Unlisted" : v)}</dd></div>`).join("")}</dl>
        ${release.detail ? `<small>${esc(release.detail)}</small>` : ""}</div><div class="magnet-actions"></div>`;
      const actions = entry.querySelector(".magnet-actions");
      function addMagnet(label, index) {
        const btn = document.createElement("button");
        btn.textContent = label;
        btn.onclick = async () => {
          btn.disabled = true;
          try { await api("release-open", {hash:release.hash, name:release.name, index}); toast("Sent to your Windows torrent app."); }
          catch (e) { toast(e.message); }
          finally { btn.disabled = false; }
        };
        actions.append(btn);
      }
      const info = document.createElement("button");
      info.className="release-info";
      info.title="Release information";
      info.setAttribute("aria-label","Release information");
      info.textContent="ⓘ";
      info.onclick=()=>inspectRelease(release);
      actions.append(info);
      if (release.fullSeason) addMagnet("Full season magnet",null);
      else if (pack && Number.isInteger(release.index)) {
        addMagnet("Episode magnet", release.index);
        addMagnet("Full pack magnet", null);
      } else addMagnet("Open magnet", release.index);
      (position < limit ? rows : overflow).append(entry);
    }
    if (total > limit) {
      const more = document.createElement("button");
      more.textContent = `Show all ${total} releases`;
      more.onclick = () => {
        overflow.hidden = !overflow.hidden;
        more.textContent = overflow.hidden ? `Show all ${total} releases` : "Show fewer releases";
      };
      rows.append(overflow, more);
    }
}
