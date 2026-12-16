(function () {
  "use strict";
  const dialog = document.querySelector("#cinema"),
    find = (id) => document.getElementById(id);
  const button = (name) => dialog.querySelector(`[data-p="${name}"]`);
  const shape = {
    play: "M6 3l14 9-14 9z",
    pause: "M7 4h3v16H7z M14 4h3v16h-3z",
    rewind: "M9 4L4 8l5 3 M5 8a9 9 0 1 1-1 8",
    forward: "M15 4l5 4-5 3 M19 8a9 9 0 1 0 1 8",
    next: "M4 4l12 8-12 8z M19 4v16",
    previous: "M20 4 8 12l12 8z M5 4v16",
    mute: "M3 9h4l5-5v16l-5-5H3z M15 8q6 4 0 8 M18 5q9 7 0 14",
    silent: "M3 9h4l5-5v16l-5-5H3z M16 9l5 6m0-6-5 6",
    subs: "M2 4h20v14H9l-5 3v-3H2z M6 9h4m3 0h5M6 13h8m2 0h2",
    queue: "m5 15 7-7 7 7",
    preferences:
      "M9.6 3.2 10 1.9h4l.4 1.3.6 1.4 1.5.8 1.5-.3 1.3-.4 2 3.5-1 1-.9 1.2v2l.9 1.2 1 1-2 3.5-1.3-.4-1.5-.3-1.5.8-.6 1.4-.4 1.3h-4l-.4-1.3-.6-1.4-1.5-.8-1.5.3-1.3.4-2-3.5 1-1 .9-1.2v-2l-.9-1.2-1-1 2-3.5 1.3.4 1.5.3 1.5-.8z M15.5 11.6a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0",
    full: "M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6",
    shrink: "M9 3v6H3m12-6v6h6m0 6h-6v6m-6 0v-6H3",
  };
  function glyph(name) {
    return `<svg viewBox="0 0 24 24" aria-hidden="true" fill="${["play", "pause", "next"].includes(name) ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="${shape[name]}"/></svg>`;
  }
  [
    "previous",
    "rewind",
    "forward",
    "next",
    "mute",
    "subs",
    "queue",
    "preferences",
    "full",
  ].forEach((n) => (button(n).innerHTML = glyph(n)));
  button("toggle").innerHTML = glyph("play") + glyph("pause");
  const languages = {
    AR: "Arabic · العربية",
    EN: "English",
    FR: "French · Français",
    ES: "Spanish · Español",
    DE: "German",
    IT: "Italian",
    PT: "Portuguese",
    RU: "Russian",
    TR: "Turkish",
    FA: "Persian",
    HI: "Hindi",
    UR: "Urdu",
    ZH: "Chinese",
    JA: "Japanese",
    KO: "Korean",
    ID: "Indonesian",
    NL: "Dutch",
    PL: "Polish",
    SV: "Swedish",
    HE: "Hebrew",
    UK: "Ukrainian",
    BN: "Bengali",
    VI: "Vietnamese",
    TH: "Thai",
    RO: "Romanian",
    EL: "Greek",
    DA: "Danish",
    FI: "Finnish",
    NO: "Norwegian",
    MS: "Malay",
    TA: "Tamil",
    TE: "Telugu",
    ML: "Malayalam",
  };
  document
    .querySelectorAll(".subtitle-languages")
    .forEach((select) =>
      Object.entries(languages).forEach(([code, label]) =>
        select.add(new Option(label, code)),
      ),
    );
  const fields = {
    size: "subSize",
    width: "subWidth",
    color: "subColor",
    background: "subBg",
    opacity: "subAlpha",
    shift: "subStep",
    skip: "playerSkip",
  };
  const form = find("playSettings"),
    timeline = find("timeline");
  let active = null,
    openingItem = null,
    video = find("screen"),
    opts = {},
    generation = 0,
    hoverTimer,
    hoverVersion = 0,
    idleTimer,
    optionsVersion = 0,
    settingsSerial = Promise.resolve();
  const clock = (sec) => timeLabel(Math.max(0, sec || 0) * 1000);
  const total = () =>
    active?.duration || (Number.isFinite(video.duration) ? video.duration : 0);
  const current = () =>
    active
      ? active.pendingSeek != null
        ? active.pendingSeek
        : active.ready
          ? active.base + (video.currentTime || 0)
          : active.target
      : 0;
  function settings() {
    if (!state.playerPrefs) return;
    if (!dialog.open) opts = { ...state.playerPrefs };
    if (!find("settings").open || !form.contains(document.activeElement)) {
      const p = state.playerPrefs;
      for (const n of ["player", "language", "skip", "shift"])
        form.elements[n].value = p[n];
    }
    find("subKeyStatus").textContent = state.subdl
      ? "Key configured"
      : "Key needed for online search";
  }
  function save(values) {
    Object.assign(opts, values);
    settingsSerial = settingsSerial
      .catch(() => {})
      .then(async () => {
        const updated = await api("player-prefs", values);
        state.playerPrefs = updated;
      });
    return settingsSerial;
  }
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await save(Object.fromEntries(new FormData(form)));
      toast("Playback settings saved");
    } catch (err) {
      toast(err.message);
    }
  };
  find("subdlSettings").onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api("subdl-key", { key: find("subKey").value.trim() });
      find("subKey").value = "";
      await load(true);
      toast("SubDL key saved");
    } catch (err) {
      toast(err.message);
    }
  };
  function message(text, external = false) {
    if(external && openingItem?.remote) {
      external=false;
      text=text.replace("Try the Windows player.", "Choose another source.");
    }
    find("cinemaMessage").textContent = text;
    find("cinemaMessage").hidden = !text;
    find("externalFallback").hidden = !external;
  }
  function wake() {
    dialog.classList.remove("quiet");
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (
        active &&
        !video.paused &&
        !active.scrub &&
        find("queueDrawer").hidden &&
        find("subDrawer").hidden &&
        find("playerDrawer").hidden &&
        !dialog.querySelector(":focus-visible")
      )
        dialog.classList.add("quiet");
    }, 3000);
  }
  function dismiss() {
    const resume = active?.resumeAfterQueue;
    if (active) active.resumeAfterQueue = false;
    if (!find("queueDrawer").hidden)
      button("queue").focus({ preventScroll: true });
    if (!find("playerDrawer").hidden)
      button(find("playerDrawer").dataset.view === "info" ? "info" : "preferences").focus({ preventScroll: true });
    find("queueDrawer").hidden = true;
    find("subDrawer").hidden = true;
    find("playerDrawer").hidden = true;
    button("queue").setAttribute("aria-expanded", "false");
    button("preferences").setAttribute("aria-expanded", "false");
    button("info").setAttribute("aria-expanded", "false");
    if (resume) {
      active.wantPlay = true;
      video.play().catch(() => {});
    }
    wake();
  }
  function queueFor(v) {
    if (v.remote) return streams.queue();
    if (active?.queueState === state && active.queue) return active.queue;
    const same = titles().filter(
      (x) =>
        x.available &&
        x.kind === v.kind &&
        (!tv(v) || norm(x.series) === norm(v.series)),
    );
    const queue = same
      .map((x) => (x.versionKey === v.versionKey ? { ...x, id: v.id } : x))
      .sort(
        tv(v)
          ? (a, b) => a.season - b.season || a.episode - b.episode || sort(a, b)
          : filmOrder,
      );
    if (active) {
      active.queueState = state;
      active.queue = queue;
    }
    return queue;
  }
  function nextItem(direction = 1) {
    if (!active) return null;
    const queue = queueFor(active.item);
    return queue[queue.findIndex((x) => x.id === active.item.id) + direction];
  }
  function queuePanel() {
    const opening = find("queueDrawer").hidden;
    dismiss();
    if (!opening) return;
    active.resumeAfterQueue = active.ready ? !video.paused : active.wantPlay;
    active.wantPlay = false;
    video.pause();
    const q = queueFor(active.item),
      list = find("queueList");
    list.replaceChildren();
    for (const v of q) {
      const tile = document.createElement("article");
      const here = v.id === active.item.id;
      const item = here
        ? {
            ...v,
            position: Math.round(current() * 1000),
            finished: active.ended,
          }
        : v;
      const b = document.createElement("button");
      b.type = "button";
      b.className = "card";
      b.innerHTML =
        cover(item) +
        `<b>${esc(v.title)}</b><small>${here ? "Now playing · " : ""}${esc(detail(v))}</small>`;
      b.disabled = here;
      b.onclick = () => open(v);
      tile.append(b);
      tile.insertAdjacentHTML("beforeend", rating(v));
      list.append(tile);
    }
    find("queueDrawer").hidden = false;
    list.classList.toggle("wide", tv(active.item));
    button("queue").setAttribute("aria-expanded", "true");
    const currentTile = list.querySelector(":disabled")?.parentElement;
    list.scrollLeft = currentTile
      ? currentTile.offsetLeft - list.firstElementChild.offsetLeft
      : 0;
    queueArrows();
  }
  function queueArrows() {
    const list = find("queueList");
    button("queue-prev").disabled = list.scrollLeft <= 1;
    button("queue-more").disabled =
      list.scrollLeft + list.clientWidth >= list.scrollWidth - 1;
  }
  find("queueList").addEventListener("scroll", queueArrows);
  new ResizeObserver(queueArrows).observe(find("queueList"));
  function styleCaption(box, txt) {
    box.style.width = opts.width + "%";
    txt.style.fontSize = opts.size + "px";
    txt.style.color = opts.color;
    txt.style.backgroundColor =
      opts.background +
      Math.round(opts.opacity * 255)
        .toString(16)
        .padStart(2, "0");
  }
  const preview = find("stylePreview");
  let previewSession, resumePreview;
  function openStylePreview() {
    if (preview.open) return;
    if (!active) {
      opts = {...state.playerPrefs};
      find("sampleText").textContent = form.elements.language.value === "AR" ? "هكذا ستظهر الترجمة على الشاشة." : "This is how your subtitles will look.";
      find("styleFrame").hidden = true;
      document.body.append(preview);
      paintStyle();
      preview.showModal();
      return;
    }
    find("styleFrame").hidden = false;
    dialog.append(preview);
    previewSession = active;
    resumePreview = active.ready ? !video.paused : active.wantPlay;
    active.wantPlay = false;
    video.pause();
    const canvas = find("styleFrame");
    canvas.width = Math.min(video.videoWidth || 640, 800);
    canvas.height = Math.round(canvas.width * (video.videoHeight || 360) / (video.videoWidth || 640));
    if (video.readyState >= 2) canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
    find("sampleText").textContent = find("captionText").textContent.trim() ||
      (find("trackLang").value === "AR" ? "هكذا ستظهر الترجمة على الشاشة." : "This is how your subtitles will look.");
    paintStyle();
    preview.showModal();
  }
  preview.addEventListener("keydown", e => e.stopPropagation());
  preview.addEventListener("cancel", e => e.stopPropagation());
  find("styleDone").onclick = () => preview.close();
  find("globalStyle").onclick = openStylePreview;
  preview.onclose = () => {
    if (active && active === previewSession && resumePreview) {
      active.wantPlay = true;
      if (active.ready) video.play().catch(() => {});
    }
    previewSession = null;
    wake();
  };
  function paintStyle() {
    styleCaption(find("captionBox"), find("captionText"));
    styleCaption(find("sampleBox"), find("sampleText"));
    for (const [key, id] of Object.entries(fields)) find(id).value = opts[key];
    for (const [name, label] of [
      ["rewind", "Backward"],
      ["forward", "Forward"],
    ]) {
      button(name).title = `${label} ${opts.skip}s`;
      button(name).dataset.caption = `${opts.skip}s ${name === "rewind" ? "back" : "forward"}`;
    }
    const ofs = active?.track?.offset || 0;
    find("offsetValue").textContent =
      (ofs > 0 ? "+" : "") + Number(ofs.toFixed(3)) + " s";
    button("earlier").textContent = `−${opts.shift} s`;
    button("later").textContent = `+${opts.shift} s`;
    button("earlier").disabled = button("later").disabled = !active?.track;
  }
  function captions() {
    const cues = active?.track?.cues,
      txt = find("captionText");
    if (!cues || !find("subOn").checked) {
      txt.textContent = "";
      return;
    }
    const t = current() - (active.track.offset || 0);
    let lo = 0,
      hi = cues.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cues[mid][0] <= t) lo = mid + 1;
      else hi = mid;
    }
    const lines = [];
    for (let i = lo - 1; i >= 0 && i >= lo - 12; i--)
      if (cues[i][1] > t) lines.unshift(cues[i][2]);
    txt.textContent = lines.join("\n");
  }
  function paint() {
    if (!active) return;
    const duration = total(),
      position = active.scrub ? +timeline.value : current();
    // The pale segment shows media actually buffered by Chromium.
    let end=position;
    for(let i=0;i<video.buffered.length;i++) {
      const start=active.base+video.buffered.start(i);
      if (start<=position+.15) end=Math.max(end,active.base+video.buffered.end(i));
    }
    timeline.style.setProperty("--buffered", (duration?Math.min(100,100*end/duration):0)+"%");
    timeline.max = duration || 1;
    if (!active.scrub) timeline.value = Math.min(position, duration);
    timeline.style.setProperty(
      "--played",
      (duration ? (position / duration) * 100 : 0) + "%",
    );
    find("playedClock").textContent = `${clock(position)} / ${clock(duration)}`;
    find("leftClock").textContent = `−${clock(duration - position)}`;
    button("toggle").classList.toggle("rr-playing", !video.paused);
    button("mute").innerHTML = glyph(
      video.muted || !video.volume ? "silent" : "mute",
    );
    button("next").disabled = !nextItem();
    button("previous").disabled = !nextItem(-1);
    captions();
  }
  function report(close = false, ended = false, keepalive = false) {
    const s = active;
    if (!s) return Promise.resolve();
    const payload = {
      token: s.token,
      sequence: ++s.seq,
      position: current(),
      duration: total(),
      close,
      ended: ended || s.ended,
    };
    if (keepalive)
      return fetch("/player-progress", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Reelroom": $("meta[name=session]").content,
        },
        body: JSON.stringify(payload),
        keepalive: true,
      }).catch(() => {});
    return api("player-progress", payload);
  }
  // One graph per live video. Keep native playback and seeking, even with boost.
  let context, soundtrack;
  function routeSound() {
    if (!context || context.state !== "running") return;
    if (!soundtrack && opts.boost) {
      const compressor = context.createDynamicsCompressor();
      compressor.threshold.value = -19;
      compressor.knee.value = 12;
      compressor.ratio.value = 3;
      compressor.attack.value = .005;
      compressor.release.value = .24;
      const gain = context.createGain();
      gain.gain.value = 2.24;
      // Smooth only the highest transients, retaining headroom below full scale.
      const peak = context.createWaveShaper();
      peak.curve = Float32Array.from({length:4097}, (_,i) => {
        const x = i/2048 - 1;
        return Math.abs(x) <= .8 ? x : Math.sign(x)*(.8+.18*Math.tanh((Math.abs(x)-.8)/.18));
      });
      compressor.connect(gain).connect(peak).connect(context.destination);
      soundtrack = {input:context.createMediaElementSource(video), compressor, peak};
    }
    if (soundtrack) {
      soundtrack.input.disconnect();
      soundtrack.input.connect(opts.boost ? soundtrack.compressor : context.destination);
    }
  }
  function prepareSound() {
    if (!opts.boost && !soundtrack) return;
    try {
      context ||= new AudioContext();
      if (context.state === "running") routeSound();
      else context.resume().then(() => { if (active && !soundtrack) routeSound(); }).catch(()=>{});
    } catch { toast("Volume boost unavailable. Using normal playback."); }
  }
  find("soundBoost").onchange = e => {
    save({boost:e.target.checked}).catch(err=>toast(err.message));
    prepareSound();
  };
  function release() {
    if (soundtrack) {
      soundtrack.input.disconnect();
      soundtrack.peak.disconnect();
      soundtrack = null;
    }
    const old = video;
    video = old.cloneNode(false);
    video.removeAttribute("src");
    old.replaceWith(video);
    old.pause();
    old.removeAttribute("src");
    old.load();
  }
  function leave(keepDialog = false) {
    clearTimeout(stallTimer);
    if (preview.open) preview.close();
    const s = active;
    const snapshot=freezeVideo();
    previousFrame?.remove();
    previousFrame=null;
    if (keepDialog && snapshot) {
      previousFrame=snapshot;
      find("seekFrame").after(snapshot);
    } else if (dialog.open) fadeFrame(snapshot,true);
    clearTimeout(s?.seekTimer);
    find("seekFrame").hidden = true;
    active = null;
    openingItem = null;
    lockControls(false);
    optionsVersion++;
    hoverVersion++;
    clearTimeout(hoverTimer);
    clearTimeout(idleTimer);
    release();
    find("hoverFrame").hidden = true;
    find("captionText").textContent = "";
    dismiss();
    message("");
    if (!keepDialog && dialog.open) {
      dialog.close();
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    }
    return s;
  }
  async function exit() {
    cancelStream();
    ++generation;
    if (!active) {
      leave();
      return;
    }
    const done = report(true);
    leave();
    try {
      await done;
    } catch (err) {
      toast(err.message);
    }
    await load(true);
  }
  function holdFrame() {
    const frame = find("seekFrame");
    if (!frame.hidden || video.readyState < 2 || !video.videoWidth) return;
    frame.width = Math.min(
      video.videoWidth,
      dialog.clientWidth || video.videoWidth,
    );
    frame.height = Math.max(
      1,
      Math.round((frame.width * video.videoHeight) / video.videoWidth),
    );
    frame.getContext("2d").drawImage(video, 0, 0, frame.width, frame.height);
    frame.hidden = false;
  }
  function source(target, mode, play = true, seeking = false) {
    const s = active;
    if(s.item.remote) watchStream(s);
    clearTimeout(s.seekTimer);
    s.pendingSeek = null;
    s.wantPlay = play;
    // Stream copying can only start at a keyframe. Decode from the exact time on seeks.
    if (target > 0 && mode === "remux") mode = "convert";
    s.target = target;
    s.base = mode === "native" ? 0 : target;
    s.ready = false;
    s.mode = mode;
    s.ended = false;
    release();
    const el = video;
    el.preload = "auto";
    prepareSound();
    el.volume = Number(opts.volume ?? 1);
    el.defaultPlaybackRate = el.playbackRate = Number(opts.speed || 1);
    el.muted = s.muted;
    find("loudness").value = el.volume;
    const codec = s.audioCodecs[s.audioIndex];
    const copyMime = {aac:"mp4a.40.2",mp3:"mp3",ac3:"ac-3",eac3:"ec-3",flac:"flac",alac:"alac",opus:"opus"}[codec];
    const supportsAudio = (value) => value && el.canPlayType(`audio/mp4; codecs="${value}"`);
    let encoding = "aac";
    if (!s.compatAudio && opts.sound === "original" && supportsAudio(copyMime)) encoding = "copy";
    else if (!s.compatAudio && supportsAudio("flac")) encoding = "flac";
    find("audioDelivery").textContent = !codec ? "No audio track" :
      (mode === "native" || encoding === "copy" ? "Original audio · " + codec.toUpperCase() :
        encoding === "flac" ? "Lossless FLAC conversion" : "High-bitrate AAC conversion");
    el.src = `/media/${s.token}/${mode === "native" ? "native" : `stream?at=${target.toFixed(3)}&copy=${mode === "remux" ? 1 : 0}&audio=${s.audioIndex}&sound=${opts.sound}&encoding=${encoding}`}`;
    message(seeking ? "" : "Loading video…");
    const listen = (ev, cb) =>
      el.addEventListener(ev, () => {
        if (active === s && video === el) cb();
      });
    listen("loadedmetadata", () => {
      if (mode === "native" && Number.isFinite(el.duration))
        s.duration = el.duration;
    });
    function startWhenPositioned() {
      if (s.ready || el.readyState < 2 || el.seeking) return;
      if (
        mode === "native" &&
        target > 0 &&
        Math.abs(el.currentTime - Math.min(target, s.duration || target)) > 0.15
      ) {
        if (el.seekable.length)
          el.currentTime = Math.min(target, s.duration || target);
        return;
      }
      s.ready = true;
      find("seekFrame").hidden = true;
      fadeFrame(previousFrame);
      previousFrame=null;
      paint();
      if (s.wantPlay)
        el.play().catch(() => {
          if (video === el) {
            message("");
            paint();
          }
        });
      else message("");
    }
    for (const event of ["loadeddata", "canplay", "seeked", "progress"])
      listen(event, startWhenPositioned);
    listen("playing", () => {
      clearTimeout(stallTimer);
      message("");
      wake();
      paint();
    });
    listen("canplay", () => {
      message("");
      paint();
    });
    listen("progress", paint);
    listen("waiting", () => {
      if(s.item.remote && !el.paused && s.ready) watchStream(s);
    });
    listen("timeupdate", () => {
      paint();
      if (s.ready && !el.paused && performance.now() - s.lastSave > 2500) {
        s.lastSave = performance.now();
        report().catch(() => {});
      }
    });
    listen("pause", () => {
      wake();
      paint();
      if (s.ready) report().catch(() => {});
    });
    listen("ended", () => {
      if (total() > 0 && current() < total() - 3) {
        if(s.item.remote) return retryStream(s);
        message("Playback stopped early. Try the Windows player.", true);
        return;
      }
      s.ended = true;
      report(false, true).catch(() => {});
      paint();
      message(
        nextItem() ? "Completed · The next title is ready." : "Completed",
      );
      wake();
    });
    listen("error", () => {
      if(s.item.remote && el.error?.code===2) return retryStream(s);
      if (mode !== "native" && encoding !== "aac" && !s.compatAudio) {
        s.compatAudio = true;
        source(Math.max(target, current()), mode, s.wantPlay, seeking);
        return;
      }
      if (mode !== "convert") {
        const nextMode =
          mode === "native" && s.canCopy && target === 0 ? "remux" : "convert";
        source(Math.max(target, current()), nextMode, s.wantPlay, seeking);
        return;
      }
      if(s.item.remote) return retryStream(s);
      message("This video could not be decoded. Try the Windows player.", true);
      wake();
    });
    el.onclick = () => {
      if (!dialog.classList.contains("locked")) toggle();
    };
    el.ondblclick = () => {
      if (!dialog.classList.contains("locked")) full();
    };
    el.load();
    paint();
  }
  // 8. One thumbnail during a title change, never a capture loop or a seek hook.
  let origin, previousFrame;
  function freezeVideo() {
    if (motion.reduced.matches || video.readyState<2 || !video.videoWidth) return;
    const frame=document.createElement("canvas");
    frame.className="rr-frame";
    frame.width=Math.min(800,video.videoWidth);
    frame.height=Math.max(1,Math.round(frame.width*video.videoHeight/video.videoWidth));
    try { frame.getContext("2d").drawImage(video,0,0,frame.width,frame.height); }
    catch { return; }
    return frame;
  }
  function fadeFrame(frame, close=false) {
    if (!frame) return;
    if (close) {
      frame.style.zIndex=10;
      document.body.append(frame);
    }
    const transform=close && origin ? playerTransform(origin) : "none";
    const animation=motion.play(frame,[{opacity:1,transform:"none"},{opacity:0,transform}],"base","out");
    animation.onfinish=animation.oncancel=()=>frame.remove();
  }
  function playerTransform(rect) {
    return `translate(${rect.left+(rect.width-innerWidth)/2}px,${rect.top+(rect.height-innerHeight)/2}px) scale(${rect.width/innerWidth},${rect.height/innerHeight})`;
  }
  function skip(direction) {
    seek(current()+direction*opts.skip);
    dialog.querySelector(".rr-skip")?.remove();
    const bubble=document.createElement("span");
    bubble.className="rr-skip";
    bubble.setAttribute("aria-hidden","true");
    bubble.style[direction>0 ? "right" : "left"]="20%";
    bubble.textContent=(direction>0 ? "+" : "−")+opts.skip+"s";
    dialog.append(bubble);
    motion.play(bubble,[{opacity:0,transform:"scale(.7)"},{opacity:1,offset:.24,transform:"scale(1)"},{opacity:0,transform:"scale(1.12)"}],"slow").onfinish=()=>bubble.remove();
  }

  let connecting, stallTimer, requestedHeight=0;
  const quality=find("streamQuality");
  function watchStream(s) {
    clearTimeout(stallTimer);
    const position=current();
    stallTimer=setTimeout(()=>{
      if(active!==s || s.ended || s.scrub || (s.ready && video.paused)) return;
      if(!s.ready || (video.readyState<3 && Math.abs(current()-position)<.5)) retryStream(s);
    },12000);
  }
  function retryStream(s) {
    if(active!==s || s.retrying) return;
    clearTimeout(stallTimer);
    if(!s.plan?.rows.length) {
      message("No more sources at this quality. Choose another quality or source.");
      video.pause();
      wake();
      return;
    }
    s.retrying=true;
    open(s.item,null,false,s.plan);
  }
  function setQuality(rows) {
    const heights=[...new Set(rows.map(r=>r.height).filter(Boolean))];
    if(!heights.includes(requestedHeight)) requestedHeight=0;
    quality.replaceChildren(new Option("Auto · prefer 1080p","0"),
      ...heights.map(h=>new Option(h+"p",h)));
    quality.value=String(requestedHeight);
    find("qualityControl").hidden=!heights.length;
  }
  quality.onchange=()=>{
    if(!openingItem?.remote) return;
    requestedHeight=Number(quality.value);
    quality.blur();
    open({...openingItem,source:null});
  };
  // Try each distinct release once. Late responses must never replace a newer video.
  async function connectStream(v,n,plan,restart,at) {
    function display(row) {
      const label=row.height?row.height+"p":row.quality;
      find("qualityText").textContent=label;
      find("playingKind").textContent=detail(v)+" · "+streams.sourceLabel(row);
      return label;
    }
    while(plan.rows.length && n===generation) {
      const row=plan.rows.shift(), request=connecting=crypto.randomUUID();
      const backup=(!v.source || plan.attempt>0) && row.height===plan.rows[0]?.height ? plan.rows[0] : null;
      const label=display(row);
      message((plan.attempt++?"Switching source":"Buffering")+" · "+label+" · "+row.provider);
      let timer;
      try {
        const attempt=api("stream-start",{item:v,hash:row.hash,index:row.index,backup,request,restart,at});
        const timeout=new Promise((_,reject)=>{
          timer=setTimeout(()=>{
            api("stream-cancel",{request}).catch(()=>{});
            attempt.then(info=>api("player-progress",{token:info.token,sequence:1,
              position:info.position,duration:info.duration,close:true})).catch(()=>{});
            reject(Error("Source timed out."));
          },18000);
        });
        const info=await Promise.race([attempt,timeout]);
        if(n===generation && info.selected) {
          display(info.selected);
          if(backup && info.selected.hash===backup.hash && info.selected.index===backup.index)
            plan.rows.shift();
        }
        return info;
      } catch(err) {
        if(backup) plan.rows.shift();
        if(!plan.rows.length) throw Error("No responsive sources at this quality. Choose another quality or source.");
      } finally {
        clearTimeout(timer);
        if(connecting===request) connecting=null;
      }
    }
    throw Error("No streaming sources available.");
  }
  setInterval(()=>{
    if(active?.item.remote) api("stream-alive",{token:active.token}).catch(()=>{});
  },60000);
  function cancelStream() {
    if(connecting) api("stream-cancel",{request:connecting}).catch(()=>{});
    connecting=null;
  }
  find("changeSource").onclick=()=>{
    if(!openingItem?.remote) return;
    video.pause();
    streams.choose(openingItem,null,true);
  };
  async function open(v, trigger, restart = false, plan=null) {
    if (!v) return;
    cancelStream();
    const same=v.remote && openingItem?.id===v.id;
    const at=same && active && !restart ? current() : undefined;
    if(!same || (!plan && v.source)) requestedHeight=0;
    if(!same) find("qualityControl").hidden=true;
    const n = ++generation;
    try {
      if(!v.remote) await api("check-file", { id: v.id });
    } catch (error) {
      if (n === generation) {
        toast(error.message);
        await load(true);
      }
      return;
    }
    if (n !== generation) return;
    if (active) {
      const previous = state.items.find((item) => item.id === active.item.id);
      if (previous) {
        previous.position = Math.round(current() * 1000);
        previous.finished = active.ended;
      }
      const commit = report(true);
      leave(true);
      try {
        await commit;
      } catch (err) {
        toast(err.message);
      }
    }
    if (n !== generation) return;
    openingItem = v;
    if (!dialog.open) {
      const card=trigger?.closest("article")?.querySelector(".poster") ||
        trigger?.closest("#hero,#titlePage")?.querySelector(".feature-cover");
      origin=card?.getBoundingClientRect();
      if (!origin?.width || origin.bottom<0 || origin.top>innerHeight) origin=null;
      dialog.showModal();
      motion.play(dialog,[{opacity:.12,transform:origin ? playerTransform(origin) : "scale(.98)"},{opacity:1,transform:"none"}]);
    }
    find("changeSource").hidden=!v.remote;
    message(v.remote?"Connecting to peers…":"Opening video…");
    find("playingTitle").textContent = v.title;
    find("playingKind").textContent = detail(v);
    find("techBadges").replaceChildren();
    try {
      let info;
      if(v.remote) {
        if(!plan) {
          const rows=await streams.sourceRows(v);
          if(n!==generation) return;
          setQuality(rows);
          const ordered=v.source?[v.source,...rows]:rows;
          const seen=new Set();
          plan={attempt:0,rows:ordered.filter(r=>{
            const key=r.hash.toLowerCase()+":"+r.index;
            if(seen.has(key) || requestedHeight && r.height!==requestedHeight) return false;
            seen.add(key);
            return true;
          })};
        }
        info=await connectStream(v,n,plan,restart,at);
      } else info = await api("player-start", { id: v.id, restart });
      if (n !== generation) {
        await api("player-progress", {
          token: info.token,
          sequence: 1,
          position: info.position,
          duration: info.duration,
          close: true,
        });
        return;
      }
      opts = { ...state.playerPrefs };
      active = {
        ...info,
        plan,
        item: v,
        seq: 0,
        lastSave: 0,
        base: 0,
        target: info.position,
        ready: false,
        muted: false,
        ended: false,
        track: null,
        scrub: false,
        audioIndex: 0,
      };
      find("trackLang").value = opts.language;
      find("subOn").checked = true;
      find("subResults").replaceChildren();
      find("subStatus").textContent = "Looking for subtitles…";
      paintStyle();
      const canHDR = !info.hdr || matchMedia("(dynamic-range: high)").matches;
      const direct = canHDR && info.direct && video.canPlayType(info.direct);
      const copy =
        canHDR && info.copyVideo && video.canPlayType(info.videoMime);
      active.canCopy = copy;
      active.defaultMode = direct ? "native" : copy ? "remux" : "convert";
      const trackSelect = find("audioChoice");
      trackSelect.replaceChildren();
      (info.tracks.length ? info.tracks : ["No audio track"]).forEach(
        (track, index) =>
          trackSelect.add(new Option(`${index + 1} · ${track}`, index)),
      );
      trackSelect.disabled = info.tracks.length < 2;
      for (const text of [info.resolution, info.hdr ? "HDR" : "SDR", info.vc.toUpperCase(), info.fileType]) {
        if (!text) continue;
        const tag = document.createElement("span");
        tag.textContent = text;
        find("techBadges").append(tag);
      }
      find("speedChoice").value = opts.speed;
      find("soundBoost").checked = opts.boost;
      find("soundChoice").value = opts.sound;
      soundDescription();
      find("mediaDetails").replaceChildren();
      for (const value of [
        info.fileType + " · " + (info.hdr ? "HDR" : "SDR"),
        ...info.streamDetails,
      ]) {
        const p = document.createElement("p");
        p.textContent = value;
        find("mediaDetails").append(p);
      }
      source(info.position, audioMode());
      wake();
      subtitle("sub-auto");
      dialog.focus();
    } catch (err) {
      if (n === generation) {
        if (err.status === 410) {
          leave();
          toast(err.message);
          await load(true);
          return;
        }
        message(err.message, true);
        find("playingTitle").textContent = v.title;
      }
    }
  }
  function audioMode() {
    return active.audioIndex === 0 && opts.sound === "original"
      ? active.defaultMode
      : active.canCopy
        ? "remux"
        : "convert";
  }
  function watchPane(name) {
    find("watchHeading").textContent = name === "tech" ? "Video information" : "Player settings";
    for (const tab of find("playerDrawer").querySelectorAll("[data-pane]"))
      tab.setAttribute("aria-pressed", String(tab.dataset.pane === name));
    for (const panel of find("playerDrawer").querySelectorAll("[data-content]"))
      panel.hidden = panel.dataset.content !== name;
  }
  for (const tab of find("playerDrawer").querySelectorAll("[data-pane]"))
    tab.onclick = () => watchPane(tab.dataset.pane);
  function panelNext() {
    const next = nextItem(), panel = find("panelNext");
    panel.hidden = !next;
    if (!next) return;
    panel.querySelector("span").textContent = next.title + " · " + detail(next);
    const img = panel.querySelector("img");
    img.hidden = !next.art && !next.remote;
    if(next.remote) img.src=streams.image(next);
    if (next.art) img.src = "/art/" + next.art;
  }
  find("speedChoice").onchange = async (e) => {
    const speed = Number(e.target.value);
    video.defaultPlaybackRate = video.playbackRate = speed;
    try {
      await save({ speed });
    } catch (error) {
      toast(error.message);
    }
  };
  function changeAudio() {
    if (!active) return;
    const at = current(),
      play = active.ready ? !video.paused : active.wantPlay;
    active.audioIndex = Number(find("audioChoice").value);
    active.compatAudio = false;
    holdFrame();
    source(at, audioMode(), play, true);
  }
  find("audioChoice").onchange = changeAudio;
  function soundDescription() {
    find("soundHint").textContent = {
      original: "Preserves the source soundtrack where supported.",
      clarity: "Reduces muddiness and gently lifts voices and fine detail.",
      night: "Softens sudden changes in volume.",
      dialogue: "Brings speech forward in busy scenes."
    }[find("soundChoice").value];
  }
  find("soundChoice").onchange = async (e) => {
    soundDescription();
    const saved = save({ sound: e.target.value });
    changeAudio();
    try {
      await saved;
    } catch (error) {
      toast(error.message);
    }
  };
  function seek(raw) {
    if (!active || !total()) return;
    const t = Math.min(Math.max(0, raw), Math.max(0, total() - 0.05));
    const local = t - active.base;
    const inRange = (ranges) => {
      for (let i = 0; i < ranges.length; i++)
        if (local >= ranges.start(i) && local < ranges.end(i)) return true;
      return false;
    };
    if (
      active.ready &&
      (active.mode === "native" ||
        (inRange(video.buffered) && inRange(video.seekable)))
    ) {
      clearTimeout(active.seekTimer);
      active.pendingSeek = null;
      video.currentTime = local;
      active.ended = false;
      message("");
      paint();
    } else {
      const s = active;
      if (s.pendingSeek == null && s.ready) s.wantPlay = !video.paused;
      holdFrame();
      s.pendingSeek = t;
      message("");
      clearTimeout(s.seekTimer);
      s.seekTimer = setTimeout(() => {
        if (active === s) source(t, s.mode, s.wantPlay, true);
      }, 80);
      paint();
    }
    wake();
  }
  function toggle() {
    if (!active) return;
    if (active.ended) {
      source(0, active.mode, true);
      return;
    }
    active.wantPlay = video.paused;
    if (active.wantPlay) video.play().catch(() => {});
    else video.pause();
    wake();
  }
  async function full() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      message("Fullscreen is unavailable in this browser.");
    }
    wake();
  }
  document.addEventListener(
    "fullscreenchange",
    () =>
      (button("full").innerHTML = glyph(
        document.fullscreenElement ? "shrink" : "full",
      )),
  );
  function applyTrack(track) {
    active.track = track;
    find("subOn").checked = true;
    find("subResults").replaceChildren();
    find("subStatus").textContent = track.name;
    paintStyle();
    captions();
  }
  async function subtitle(route, extra = {}) {
    const s = active;
    if (!s) return;
    const rev = ++optionsVersion,
      lang = find("trackLang").value;
    if (route === "sub-auto") {
      s.track = null;
      paintStyle();
      captions();
    }
    find("subStatus").textContent =
      route === "sub-upload" ? "Reading subtitle…" : "Checking subtitles…";
    try {
      const r = await api(route, { ...extra, token: s.token, language: lang });
      if (s !== active || rev !== optionsVersion) return;
      if (r.track || r.cues) {
        applyTrack(r.track || r);
        return;
      }
      const list = find("subResults");
      list.replaceChildren();
      for (const option of r.options || []) {
        const b = document.createElement("button");
        b.textContent = (option.exact ? "Exact release · " : "") + option.label;
        b.onclick = () => subtitle("sub-select", { choice: option.choice });
        list.append(b);
        if (list.childElementCount<=6) motion.rise(b,6,(list.childElementCount-1)*motion.ms("stagger-step"));
      }
      find("subStatus").textContent = list.childElementCount
        ? `Choose a ${languages[lang] || lang} subtitle for this release.`
        : "No matching subtitle found. Search again or upload a file.";
    } catch (err) {
      if (s === active && rev === optionsVersion)
        find("subStatus").textContent = err.message;
    }
  }
  async function shift(direction) {
    if (!active?.track) return;
    active.track.offset = Math.max(
      -86400,
      Math.min(86400, (active.track.offset || 0) + direction * opts.shift),
    );
    paintStyle();
    captions();
    await api("sub-offset", {
      token: active.token,
      language: find("trackLang").value,
      offset: active.track.offset,
    });
  }
  find("trackLang").onchange = () => {
    find("subResults").replaceChildren();
    subtitle("sub-auto");
  };
  find("subOn").onchange = captions;
  find("captionFile").onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      find("subStatus").textContent = "Choose a subtitle under 4 MB.";
      return;
    }
    const s = active,
      reader = new FileReader();
    reader.onload = () => {
      if (s === active)
        subtitle("sub-upload", {
          content: reader.result.split(",")[1],
          name: file.name,
        });
    };
    reader.readAsDataURL(file);
  };
  for (const [key, id] of Object.entries(fields)) {
    if (preview.contains(find(id))) find(id).oninput = (e) => {
      opts[key] = e.target.type === "color" ? e.target.value : Number(e.target.value);
      styleCaption(find("sampleBox"), find("sampleText"));
      styleCaption(find("captionBox"), find("captionText"));
    };
    find(id).onchange = async (e) => {
      const input = e.target;
      if (!input.reportValidity()) return;
      try {
        await save({
          [key]: ["color", "background"].includes(key)
            ? input.value
            : Number(input.value),
        });
        paintStyle();
        captions();
      } catch (err) {
        toast(err.message);
      }
    };
  }
  find("loudness").oninput = (e) => {
    video.volume = +e.target.value;
    video.muted = false;
    if (active) active.muted = false;
    paint();
    wake();
  };
  find("loudness").onchange = () =>
    save({ volume: video.volume }).catch((err) => message(err.message));
  timeline.oninput = () => {
    if (active) {
      active.scrub = true;
      paint();
    }
  };
  timeline.onchange = () => {
    if (active) {
      active.scrub = false;
      seek(+timeline.value);
    }
  };
  timeline.onpointermove = (e) => {
    if (!active || !total()) return;
    const s = active,
      box = timeline.getBoundingClientRect(),
      x = Math.min(box.width, Math.max(0, e.clientX - box.left)),
      at = Math.min(Math.max(0, total() - 0.2), (x / box.width) * total()),
      tip = find("hoverFrame");
    tip.hidden = false;
    tip.querySelector("span").textContent = clock(at);
    tip.style.left = Math.max(92, Math.min(box.width - 92, x)) + "px";
    const ver = ++hoverVersion;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => {
      const image = new Image();
      image.onload = () => {
        if (ver === hoverVersion && s === active) {
          tip.querySelector("img").src = image.src;
          tip.querySelector("img").hidden = false;
        }
      };
      image.onerror = () => {
        if (ver === hoverVersion) tip.querySelector("img").hidden = true;
      };
      image.src = `/media/${s.token}/preview?at=${Math.floor(at)}`;
    }, 130);
  };
  timeline.onpointerleave = () => {
    ++hoverVersion;
    clearTimeout(hoverTimer);
    find("hoverFrame").hidden = true;
  };
  dialog.addEventListener("pointermove", wake);
  function lockControls(locked) {
    if (locked!==dialog.classList.contains("locked"))
      motion.play(find("controlLock").querySelector("svg"),[{transform:"scale(.75) rotate(-12deg)"},{transform:"none"}],"base","spring");
    dialog.classList.toggle("locked", locked);
    find("controlLock").setAttribute("aria-pressed", String(locked));
    find("controlLock").title = locked ? "Unlock controls" : "Lock controls";
    dialog.querySelector(".cinema-bottom").inert = locked;
    if (locked) dismiss();
    wake();
  }
  dialog.oncancel = (e) => {
    e.preventDefault();
    if (dialog.classList.contains("locked")) { wake(); return; }
    if (
      !find("subDrawer").hidden ||
      !find("queueDrawer").hidden ||
      !find("playerDrawer").hidden
    )
      dismiss();
    else exit();
  };
  dialog.addEventListener("keydown", (e) => {
    if (dialog.classList.contains("locked")) return;
    if (
      e.target.matches(
        "input:not([type=range]):not([type=checkbox]),select,textarea",
      ) ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey
    )
      return;
    const key = e.key.toLowerCase();
    if (
      !find("queueDrawer").hidden &&
      ["arrowleft", "arrowright"].includes(key)
    ) {
      const cards = [
        ...find("queueList").querySelectorAll("button:not(:disabled)"),
      ];
      const index = cards.indexOf(document.activeElement);
      cards[
        Math.max(
          0,
          Math.min(cards.length - 1, index + (key === "arrowright" ? 1 : -1)),
        )
      ]?.focus();
      e.preventDefault();
      return;
    }
    if (
      !find("queueDrawer").hidden &&
      key === " " &&
      !e.target.closest("button")
    ) {
      e.preventDefault();
      return;
    }
    if (key === "f") full();
    else if (key === "c") {
      find("subOn").checked = !find("subOn").checked;
      captions();
    } else if (key === "arrowleft") skip(-1);
    else if (key === "arrowright") skip(1);
    else if (key === " " && !e.target.closest("button")) toggle();
    else return;
    e.preventDefault();
    wake();
  });
  dialog.addEventListener("click", async (e) => {
    const action = e.target.closest("[data-p]")?.dataset.p;
    if (!action) return;
    try {
      if (action === "exit") {
        await exit();
        return;
      }
      if (action === "external" && openingItem) {
        const id = openingItem.id;
        await exit();
        await api("play", { id });
        return;
      }
      if (!active) return;
      if (action === "lock") {
        lockControls(!dialog.classList.contains("locked"));
        return;
      }
      switch (action) {
        case "subtitle-style":
          openStylePreview();
          break;
        case "toggle":
          if (!find("queueDrawer").hidden) {
            dismiss();
            break;
          }
          toggle();
          break;
        case "rewind":
          skip(-1);
          break;
        case "forward":
          skip(1);
          break;
        case "full":
          await full();
          break;
        case "panel-next":
        case "next":
          await open(nextItem());
          break;
        case "previous":
          await open(nextItem(-1));
          break;
        case "queue":
          queuePanel();
          break;
        case "queue-prev":
        case "queue-more":
          find("queueList").scrollBy({
            left:
              (action === "queue-prev" ? -1 : 1) *
              find("queueList").clientWidth *
              0.85,
            behavior: motion.reduced.matches ? "instant" : "smooth",
          });
          break;
        case "info":
        case "preferences": {
          const drawer = find("playerDrawer");
          const show = drawer.hidden || drawer.dataset.view !== action;
          dismiss();
          drawer.dataset.view = action;
          drawer.hidden = !show;
          button(action).setAttribute("aria-expanded", String(show));
          watchPane(action === "info" ? "tech" : "playback");
          if (show) panelNext();
          if (show) (action === "info" ? drawer.querySelector("[data-p=dismiss]") : find("playerSkip")).focus();
          break;
        }
        case "subs": {
          const show = find("subDrawer").hidden;
          dismiss();
          find("subDrawer").hidden = !show;
          break;
        }
        case "dismiss":
          dismiss();
          break;
        case "mute":
          video.muted = !video.muted;
          active.muted = video.muted;
          paint();
          break;
        case "lookup":
          await subtitle("sub-search");
          break;
        case "upload":
          find("captionFile").click();
          break;
        case "earlier":
          await shift(-1);
          break;
        case "later":
          await shift(1);
          break;
      }
      wake();
    } catch (err) {
      message(err.message);
    }
  });
  window.addEventListener("pagehide", () => {
    cancelStream();
    if (active) report(true, false, true);
  });
  window.reelPlayer = { open, settings };
  settings();
})();
