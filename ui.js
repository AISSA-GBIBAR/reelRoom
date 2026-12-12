"use strict";
const $ = (s) => document.querySelector(s),
  esc = (x) =>
    String(x ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
const paths = {
  search: "M20 20l-5-5 M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0",
  settings: "M4 6h6m4 0h6M4 12h10m4 0h2M4 18h2m4 0h10M10 4v4m5 2v4m-7 2v4",
  folder: "M2 6a2 2 0 0 1 2-2h5l3 3h8a2 2 0 0 1 2 2v10H2zM12 10v6m-3-3h6",
  refresh:
    "M20 4v6h-6M4 20v-6h6M5 9a8 8 0 0 1 14-2l1 3M4 14l1 3a8 8 0 0 0 14-2",
  edit: "M4 16L16 4l4 4L8 20H4zM14 6l4 4",
  play: "M6 3l15 9-15 9z",
  Movies: "M3 5h18v15H3zM3 10h18M8 5l-3 5m10-5-3 5m9-5-3 5",
  "TV Series": "M2 5h20v14H2zM8 22h8M9 2l3 3 3-3",
  "Other Videos": "M2 6h13v12H2zM15 10l7-4v12l-7-4z",
};
const icon = (k) =>
  `<svg aria-hidden="true" viewBox="0 0 24 24" fill="${k === "play" ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="${paths[k]}"/></svg>`;
document
  .querySelectorAll("[data-icon]")
  .forEach((e) => (e.innerHTML = icon(e.dataset.icon)));
const kinds = ["Movies", "TV Series", "Other Videos"],
  search = $("#search"),
  suggest = $("#suggest"),
  form = $("#editForm"),
  field = (n) => form.elements.namedItem(n);
let state = { items: [], roots: [], status: {} },
  category = "Home",
  series = "",
  season = null,
  editing = 0,
  results = [],
  selected = -1,
  timer,
  notice,
  stopped = false,
  last = "",
  seq = 0,
  previous = null;
const item = (id) => state.items.find((v) => v.id === +id),
  norm = (s) => s.normalize("NFKC").toLowerCase().trim(),
  tv = (v) => v.kind === kinds[1],
  episode = (v) =>
    `S${String(v.season).padStart(2, "0")} E${String(v.episode).padStart(2, "0")}`,
  sort = (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true });
function toast(msg) {
  let t = $("#toast");
  ($("dialog[open]") || document.body).append(t);
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(notice);
  notice = setTimeout(() => (t.hidden = true), 5200);
}
async function api(path, data = {}) {
  const r = await fetch("/" + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Reelroom": $("meta[name=session]").content,
    },
    body: JSON.stringify(data),
  });
  const v = await r.json();
  if (!r.ok) throw Error(v.error || "Session expired. Reload this page.");
  return v;
}
function groups() {
  let map = new Map(),
    list = [];
  for (const v of state.items) {
    if (!tv(v)) {
      list.push(v);
      continue;
    }
    let k = norm(v.series),
      g = map.get(k);
    if (!g) {
      g = { ...v, title: v.series, group: true, count: 0, art: "", rank: -1 };
      map.set(k, g);
      list.push(g);
    }
    g.count++;
    let rank = v.seriesCustom ? 3 : v.poster ? 2 : v.art ? 1 : 0;
    if (rank > g.rank) Object.assign(g, { rank, art: v.seriesArt || v.art, id: v.id });
  }
  return list.sort(sort);
}
function detail(v) {
  return v.group
    ? `${v.count} episode${v.count === 1 ? "" : "s"}`
    : tv(v)
      ? `${v.series} · ${episode(v)}`
      : [v.kind, v.year].filter(Boolean).join(" · ");
}
function rating(v) {
  if (!v || v.kind === "Other Videos") return "";
  const info = v.group ? v.seriesImdb : v.imdb;
  if (!info || !/^tt[0-9]+$/.test(info.id)) return '<span class="imdb missing" title="No verified IMDb match">IMDb · Unavailable</span>';
  const score = typeof info.score === "number" ? info.score.toFixed(1) + "/10" : "Unrated";
  const label = esc(v.title + " on IMDb · " + score);
  return `<a class="imdb" href="https://www.imdb.com/title/${info.id}/" target="_blank" rel="noopener noreferrer" aria-label="${label}" title="${label}"><b>IMDb</b> ${score} <span aria-hidden="true">↗</span></a>`;
}
function watchBadge(v) {
  if(v.group || (!v.finished && !(v.position>0))) return "";
  return `<span class="watch-badge">${v.finished ? "✓ Completed" : "Resume · "+timeLabel(v.position)}</span>`;
}
function cover(v) {
  return `<span class="poster">${v.art ? `<img loading="lazy" src="/art/${esc(v.art)}" alt="">` : `<strong>${esc(v.title)}</strong>`}${watchBadge(v)}<span class="play-overlay" aria-hidden="true">${icon("play")}</span></span>`;
}
function card(v) {
  return `<article><button class="card" data-act="${v.group ? "series" : "play"}" data-id="${v.id}" title="${esc(v.title)}">${cover(v)}<b>${esc(v.title)}</b><small>${esc(detail(v))}</small></button>${rating(v)}<button class="edit" aria-label="Edit ${esc(v.title)}" title="${v.group ? "Edit series cover and first listed video" : "Edit details"}" data-act="edit" data-id="${v.id}" data-group="${!!v.group}">${icon("edit")}</button></article>`;
}
function matches() {
  const q = norm(search.value);
  if (!q) return [];
  const list = groups().concat(state.items.filter(tv));
  return list
    .filter((v) =>
      norm(
        [v.title, v.series, v.year, tv(v) && !v.group ? episode(v) : ""].join(
          " ",
        ),
      ).includes(q),
    )
    .sort(
      (a, b) =>
        Number(norm(b.title).startsWith(q)) -
          Number(norm(a.title).startsWith(q)) ||
        Number(!!b.group) - Number(!!a.group) ||
        sort(a, b),
    );
}
function hide() {
  suggest.hidden = true;
  search.setAttribute("aria-expanded", "false");
  search.removeAttribute("aria-activedescendant");
  selected = -1;
}
function suggestions() {
  results = matches().slice(0, 8);
  hide();
  if (!results.length) return;
  suggest.innerHTML = results
    .map(
      (v, i) =>
        `<button role="option" tabindex="-1" id="opt${i}" data-act="suggest" data-id="${i}">${esc(v.title)}<small>${esc(detail(v))}</small></button>`,
    )
    .join("");
  suggest.hidden = false;
  search.setAttribute("aria-expanded", "true");
}
function grid(list, wide = false) {
  return list.length
    ? `<div class="grid ${wide ? "wide" : ""}">${list.map(card).join("")}</div>`
    : '<p class="muted">No videos here yet.</p>';
}
function updateArrows(rail) {
  const shelf = rail.querySelector(".shelf");
  rail.querySelector('[data-slide="-1"]').disabled = shelf.scrollLeft <= 1;
  rail.querySelector('[data-slide="1"]').disabled = shelf.scrollLeft + shelf.clientWidth >= shelf.scrollWidth - 2;
}
const railObserver = new ResizeObserver(entries => entries.forEach(({target}) => {
  if(target.isConnected) updateArrows(target.closest(".rail"));
}));
function shelf(title, cards, options = {}) {
  if (!cards.length) return "";
  const arrows = [-1, 1].map(direction => {
    const side = direction < 0 ? "left" : "right";
    return `<button class="arrow edge-${side}" data-slide="${direction}" aria-label="Scroll ${esc(title)} ${side}"><span aria-hidden="true">${direction < 0 ? "❮" : "❯"}</span></button>`;
  }).join("");
  return `<section class="rail"><div class="rowhead"><div><h3>${esc(title)}</h3>${options.note ? `<small>${esc(options.note)}</small>` : ""}</div>${options.action || ""}</div><div class="rail-stage"><div class="shelf ${options.wide ? "wide" : ""}">${cards.join("")}</div>${arrows}</div></section>`;
}

function discoveryCard(v) {
  if (!/^tt[0-9]+$/.test(v.id)) return "";
  const url = `https://www.imdb.com/title/${v.id}/`;
  return `<article><a class="card catalog-card" href="${url}" target="_blank" rel="noopener noreferrer" aria-label="View ${esc(v.title)} on IMDb"><span class="poster">${v.art ? `<img loading="lazy" src="/art/${esc(v.art)}" alt="">` : `<strong>${esc(v.title)}</strong>`}<span class="play-overlay" aria-hidden="true">↗</span></span><b>${esc(v.title)}</b><small>${esc(v.kind)} · ${esc(v.date || "")}</small></a>${rating({title:v.title,imdb:{id:v.id,score:v.score}})}</article>`;
}

function discoveryRows() {
  const names = {trending:"Trending now",recent:"Recently released",movies:"Top movies of all time",series:"Top TV shows of all time"};
  return Object.entries(names).map(([key,label]) => {
    const data=state.discovery?.[key];
    const urls = {trending:"https://www.imdb.com/chart/moviemeter/",recent:"https://www.imdb.com/calendar/",movies:"https://www.imdb.com/chart/top/",series:"https://www.imdb.com/chart/toptv/"};
    const action = `<a class="chart-link" href="${urls[key]}" target="_blank" rel="noopener noreferrer">IMDb ↗</a>`;
    if (!data) return `<section class="discovery-empty"><div class="rowhead"><h3>${label}</h3>${action}</div><small>${state.status.busy ? "Updating titles…" : "Online titles unavailable. Open the IMDb list."}</small></section>`;
    const asOf = new Date(data.updated*1000).toLocaleDateString(undefined,{month:"short",day:"numeric"});
    return shelf(label,data.entries.map(discoveryCard),{action,note:`${data.source} · Updated ${asOf}`});
  }).join("");
}

function homeFeature(titles) {
  const history = state.items.filter(v => v.opened && v.kind !== "Other Videos").sort((a,b)=>b.opened-a.opened);
  const last = history[0];
  if (last && !last.finished) return {video:last,label:"Continue watching"};
  if (last && tv(last)) {
    const next = state.items.filter(v => tv(v) && norm(v.series)===norm(last.series) && !v.finished && (v.season>last.season || v.season===last.season && v.episode>last.episode)).sort((a,b)=>a.season-b.season || a.episode-b.episode)[0];
    if (next) return {video:next,label:"Up next"};
  }
  const choices = titles.filter(v => v.kind !== "Other Videos" && !v.finished);
  const pool = choices.length ? choices : titles;
  const daily = Math.floor(Date.now()/86400000);
  return {video:pool[daily % pool.length],label:"Suggested for you"};
}

function timeLabel(ms) {
  const seconds=Math.floor(ms/1000);
  return `${Math.floor(seconds/3600) ? Math.floor(seconds/3600)+":" : ""}${String(Math.floor(seconds/60)%60).padStart(2,"0")}:${String(seconds%60).padStart(2,"0")}`;
}
function render() {
  const offsets = new Map([...document.querySelectorAll(".rail")].map(rail=>[rail.querySelector("h3").textContent,rail.querySelector(".shelf").scrollLeft]));
  railObserver.disconnect();
  let list = groups(),
    q = norm(search.value),
    hero = $("#hero"),
    heading = $("#heading"),
    body = $("#content");
  $("nav").innerHTML = ["Home", ...kinds]
    .map(
      (k) =>
        `<button class="${category === k ? "active" : ""}" data-act="nav" data-name="${k}">${k}</button>`,
    )
    .join("");
  hero.hidden = !!(q || series || category !== "Home");
  const {video:v,label} = homeFeature(list);
  const backdrop = v && (tv(v) && !v.group ? v.art : v.backdrop || v.frame || v.art);
  if (!hero.hidden)
    hero.innerHTML = v
      ? `${backdrop ? `<img class="backdrop" src="/art/${backdrop}" alt="">` : ""}<div class="copy"><div class="eyebrow">${label}</div><h1>${esc(v.title)}</h1><p>${esc(detail(v))}</p>${rating(v)}<div class="actions"><button class="red" data-act="${v.group ? "series" : "play"}" data-id="${v.id}">${icon("play")}${v.group ? "View episodes" : v.position && !v.finished ? "Resume at "+timeLabel(v.position) : "Play"}</button>${label==="Continue watching" ? `<button data-act="finish" data-id="${v.id}">Mark as watched</button>` : ""}</div></div>${v.art ? `<img class="feature-cover ${tv(v)&&!v.group ? "landscape":""}" src="/art/${v.art}" alt="">`:""}`
      : `<div class="copy"><div class="eyebrow">Your local collection</div><h1>Your private<br>cinema<em>.</em></h1><p>Bring your movies, series and personal videos together. Choose a folder to start your library.</p><div class="actions"><button class="red" data-act="add">${icon("folder")}Add video folder</button></div></div>`;
  heading.textContent = "My library";
  if (q) {
    heading.textContent = `Results for “${search.value.trim()}”`;
    let m = matches();
    body.innerHTML = m.length
      ? grid(m)
      : '<p class="muted">No matching titles. Try a shorter name.</p>';
  } else if (series) {
    const eps = state.items
      .filter((v) => tv(v) && norm(v.series) === norm(series))
      .sort(
        (a, b) => a.season - b.season || a.episode - b.episode || sort(a, b),
      );
    if (!eps.length) {
      series = "";
      return render();
    }
    const seasons = [...new Set(eps.map((v) => v.season))];
    if (!seasons.includes(season)) season = seasons[0];
    heading.textContent = series;
    body.innerHTML =
      `<button data-act="back">← Back to library</button> ${rating({...eps[0],group:true,title:series})}<div class="seasons">${seasons.map((n) => `<button class="${n === season ? "active" : ""}" data-act="season" data-id="${n}">Season ${n}</button>`).join("")}</div>` +
      grid(
        eps.filter((v) => v.season === season),
        true,
      );
  } else if (category !== "Home") {
    heading.textContent = category;
    body.innerHTML = grid(
      list.filter((v) => v.kind === category),
      category === kinds[2],
    );
  } else if (!list.length) {
    body.innerHTML = `<div class="intro">${kinds.map((k, i) => `<button data-act="add">${icon(k)}<span>${k}<small>${["Films and their posters", "Grouped by season and episode", "Clips and personal recordings"][i]}</small></span></button>`).join("")}</div>`;
  } else
    body.innerHTML = kinds.map(k => {
      const entries=list.filter(v=>v.kind===k);
      return shelf(k,entries.map(card),{wide:k===kinds[2],action:`<button data-act="nav" data-name="${k}">View all (${entries.length}) ›</button>`});
    }).join("");
  if (!q && !series && category === "Home") {
    const unfinished=state.items.filter(v=>v.opened && !v.finished && v.kind!=="Other Videos").sort((a,b)=>b.opened-a.opened);
    if (unfinished.length) body.insertAdjacentHTML("afterbegin",shelf("Continue watching",unfinished.map(card)));
    body.insertAdjacentHTML("beforeend",discoveryRows());
  }
  body.querySelectorAll(".rail").forEach(rail => {
    const shelf = rail.querySelector(".shelf");
    shelf.scrollLeft = offsets.get(rail.querySelector("h3").textContent) || 0;
    shelf.onscroll = () => updateArrows(rail);
    railObserver.observe(shelf);
    updateArrows(rail);
  });
}
function settings() {
  window.reelPlayer?.settings();
  $("#folders").innerHTML =
    state.roots
      .map(
        (f, i) =>
          `<div class="folder"><span>${esc(f.path)}${f.online ? "" : " · Unavailable"}</span><button data-act="remove" data-id="${i}">Remove</button></div>`,
      )
      .join("") || "<p>No folders selected.</p>";
  $("#keyStatus").textContent = state.key
    ? "Online lookup configured."
    : "Local covers only. No TMDB key configured.";
  $("#location").textContent =
    `Database, artwork and app.log are stored in ${state.home}`;
}
async function load(force = false) {
  clearTimeout(timer);
  const id = ++seq;
  try {
    const data = await api("state");
    if (id !== seq || stopped) return;
    state = data;
    let key = JSON.stringify([data.items, data.roots, data.key, data.discovery]);
    $("#status").textContent =
      `${data.items.length} video${data.items.length === 1 ? "" : "s"} · ${data.status.message}`;
    if (force || key !== last) {
      last = key;
      render();
      settings();
      if (document.activeElement === search) suggestions();
    }
  } catch (e) {
    $("#status").textContent =
      "Connection lost. Reopen Reelroom from the shortcut.";
  } finally {
    if (id === seq && !stopped)
      timer = setTimeout(() => load(), state.status.busy ? 1100 : 12000);
  }
}
function tvFields() {
  let on = field("kind").value === kinds[1];
  $("#tvFields").hidden = $("#groupLabel").hidden = !on;
  field("series").required = on;
}
field("kind").onchange = tvFields;
function edit(v, group) {
  editing = v.id;
  form.reset();
  for (const k of ["title", "kind", "year", "series", "season", "episode"])
    field(k).value = v[k];
  field("seriesCover").checked = group;
  field("renameSeries").checked = group;
  $("#filepath").textContent = v.path;
  tvFields();
  $("#editor").showModal();
}
async function run(a, id, name, group) {
  const v = item(id);
  if (a === "settings") {
    settings();
    $("#settings").showModal();
    return;
  }
  if (a === "edit") {
    edit(v, group);
    return;
  }
  if (a === "finish") { await api("finish",{id}); await load(); return; }
  if (a === "play") {
    if ((state.playerPrefs?.player || "app") === "app") { await window.reelPlayer.open(v); return; }
    await api("play", { id });
    await load();
    return;
  }
  if (a === "suggest") {
    const r = results[id];
    search.value = r.title;
    hide();
    render();
    return run(r.group ? "series" : "play", r.id);
  }
  if (["home", "nav", "series", "back", "season"].includes(a)) {
    if (a === "series") {
      previous = { category, q: search.value, y: scrollY };
      series = v.series;
      season = null;
    } else if (a === "season") season = +id;
    else {
      series = "";
      category = a === "back" ? previous?.category || "Home" : name || "Home";
    }
    search.value = a === "back" ? previous?.q || "" : "";
    hide();
    render();
    window.scrollTo(0, a === "back" ? previous?.y || 0 : 0);
    return;
  }
  if (a === "stop") {
    await api("stop");
    stopped = true;
    clearTimeout(timer);
    $("#settings").close();
    $("main").innerHTML =
      '<section class="library"><h2>Reelroom has stopped.</h2><p>Close this tab and use the desktop shortcut to reopen your library.</p></section>';
    $("header").hidden = true;
    return;
  }
  if (a === "remove") {
    if (
      !confirm(
        "Remove this folder from your library? Your files will stay on disk.",
      )
    )
      return;
    await api("remove", { path: state.roots[id].path });
  } else if (a === "clearKey") {
    await api("key", { key: "" });
    $("#key").value = "";
  } else if (a === "reset") {
    if (
      !confirm(
        "Restore detected details and remove the custom cover for this video?",
      )
    )
      return;
    await api("edit", { id: editing, reset: true });
    $("#editor").close();
  } else if (a === "refresh" || a === "add") {
    await api(a);
    if (a === "refresh") toast("Checking your video folders…");
  }
  await load(true);
}
document.addEventListener("click", async (e) => {
  if (!e.target.closest(".search")) hide();
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.slide) {
    const shelf = b.closest(".rail").querySelector(".shelf");
    shelf.scrollBy({left: Number(b.dataset.slide) * shelf.clientWidth * .85, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"});
    return;
  }
  if (b.hasAttribute("data-close")) {
    b.closest("dialog").close();
    return;
  }
  if (!b.dataset.act) return;
  b.disabled = true;
  try {
    await run(
      b.dataset.act,
      b.dataset.id,
      b.dataset.name,
      b.dataset.group === "true",
    );
  } catch (e) {
    toast(e.message);
  } finally {
    b.disabled = false;
  }
});
search.oninput = () => {
  series = "";
  render();
  suggestions();
};
search.onfocus = suggestions;
search.onkeydown = (e) => {
  if (e.key === "Escape") {
    e.preventDefault();
    hide();
    return;
  }
  if (e.key === "Enter") {
    e.preventDefault();
    if (selected >= 0) run("suggest", selected).catch((e) => toast(e.message));
    else hide();
    return;
  }
  if (!["ArrowDown", "ArrowUp"].includes(e.key)) return;
  e.preventDefault();
  if (suggest.hidden) suggestions();
  if (!results.length) return;
  selected =
    selected < 0
      ? e.key === "ArrowDown"
        ? 0
        : results.length - 1
      : (selected + (e.key === "ArrowDown" ? 1 : -1) + results.length) %
        results.length;
  Array.from(suggest.children).forEach((b, i) => {
    b.classList.toggle("selected", i === selected);
    b.setAttribute("aria-selected", i === selected);
  });
  search.setAttribute("aria-activedescendant", "opt" + selected);
  suggest.children[selected].scrollIntoView({ block: "nearest" });
};
$("#keyForm").onsubmit = async (e) => {
  e.preventDefault();
  try {
    await api("key", { key: $("#key").value });
    $("#key").value = "";
    await load(true);
    toast("Saved. Checking for posters…");
  } catch (e) {
    toast(e.message);
  }
};
form.onsubmit = async (e) => {
  e.preventDefault();
  try {
    let data = Object.fromEntries(new FormData(form));
    data.id = editing;
    let f = $("#upload").files[0];
    if (f) {
      if (f.size > 10000000) throw Error("Choose an image under 10 MB.");
      let bytes = new Uint8Array(await f.arrayBuffer()),
        s = "";
      for (let i = 0; i < bytes.length; i += 8192)
        s += String.fromCharCode(...bytes.subarray(i, i + 8192));
      data.image = btoa(s);
    }
    await api("edit", data);
    $("#editor").close();
    await load(true);
    toast("Changes saved");
  } catch (e) {
    toast(e.message);
  }
};
if (location.search === "?launch") {
  history.replaceState(null, "", "/");
  api("launch").catch((e) => toast(e.message));
}
load(true);
