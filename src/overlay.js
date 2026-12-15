/*
  Injected into the page under review. Runs in the browser, not in Node.

  Kept as a plain .js file rather than a template string in annotate.mjs so that
  its own backticks and ${...} don't have to be escaped — and so it stays readable
  and editable as normal code.

  It talks to Node through two functions Playwright exposes on window:
    __aynaSubmit(payload) — one comment, with element context and pasted images
    __aynaDone()          — the user is finished
*/
(() => {
  if (window.__aynaLoaded) return;
  window.__aynaLoaded = true;

  const NS = 'ayna-ov';
  /*
    The bar's left end. On a narrow window the Activity button stands in for
    the name; written with the drawer's current state, because each phase
    rebuilds the bar's markup.
  */
  // A window with its side column: the rail. One mark for it everywhere — the
  // bar's Activity button on a narrow window, the rail's own fold on a wide one.
  // The name as people read it, in the bar and on the lines ayna signs. The
  // lane, the classes and the command stay lowercase; this is only what shows.
  const AYNA = 'Ayna';
  // How each lane signs its lines.
  const SPEAKER = { you: 'You', agent: 'Agent', ayna: AYNA };
  function agentName(tool) {
    if (tool === 'user') return 'You';
    return tool ? tool[0].toUpperCase() + tool.slice(1) : 'Agent';
  }
  const actor = tool => ({ lane: tool === 'user' ? 'you' : 'agent', who: agentName(tool) });
  function author(source) {
    if (source === 'audit' || source === 'impeccable') return { lane: 'ayna', who: AYNA };
    return actor(source);
  }
  // The folded rail's width; the page is inset by the same amount.
  const SPINE = '48px';
  // A page split down the middle: before on one side, after on the other.
  const COMPARE_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/>' +
    '<path d="M12 2v20"/><path d="M12 5h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-7z" fill="currentColor" stroke="none"/></svg>';
  const RAIL_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></svg>';
  const brand = () =>
    '<button data-act="activity" class="' + NS + '-ghost" aria-label="Activity" aria-expanded="' +
    String(drawerOpen) + '">' + RAIL_ICON +
    '<span class="' + NS + '-activity-dot"></span></button>' +
    '<span class="' + NS + '-brand">' + AYNA + '</span>';
  // The Tasks button's face: an icon that stays, and a word that gives way when
  // the bar is short of room.
  const TASKS_FACE =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11"/>' +
    '<path d="M4 6h.01M4 12h.01M4 18h.01"/></svg><span class="' + NS + '-label">Tasks</span>';
  /*
    The project's dashboard, opened in a tab beside this one.

    It lives in the activity rail's header, which shares the bar's line, and not
    on the bar itself: the bar is full at a half-screen window, and a fifth
    button there turned every mode's name into an icon for everyone at that
    width. The rail shows this window's story and the dashboard shows the whole
    project's, so the two sit together. Folded, the rail drops it; the Tasks
    list links to the dashboard as well, at every width.
  */
  const DASH_BUTTON =
    '<button data-act="dashboard" class="' + NS + '-rail-dash" aria-label="Dashboard" title="Every task, page and agent in this project — opens in a new tab">' +
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="8" height="10" rx="1.5"/>' +
    '<rect x="13" y="3" width="8" height="6" rx="1.5"/><rect x="13" y="11" width="8" height="10" rx="1.5"/>' +
    '<rect x="3" y="15" width="8" height="6" rx="1.5"/></svg><span class="' + NS + '-label">Dashboard</span></button>';
  /*
    The rail's width, as the browser's arithmetic rather than a number.

    A fixed 264px was an eighth of a 2000px window — prose wrapped at thirty-odd
    characters while the page beside it had 1700px it was not using. A share of
    the window, bounded at both ends, follows the window by itself, and because
    the page's inset points at this same expression a window resize still costs
    no script at all. Dragging the rail's edge overrides it with --ayna-rail-w.
  */
  const RAIL_AUTO = 'clamp(300px, 24vw, 480px)';
  /*
    The bar's three compact forms, each written once and scoped to `bar`: by
    the container queries for the widths they were measured at, and by fitBar
    for windows whose fonts make those widths wrong.
  */
  // The hint goes first; "Sent — waiting for Claude" is state, not a hint, so it stays.
  const QUIET = (bar) => `${bar} .${NS}-hint:not(.${NS}-waiting) { display: none; }`;
  // Mode names give way to their icons, and review's end-the-round actions move behind ⋯.
  const COMPACT = (bar) => `
    ${bar} .${NS}-modes .${NS}-label { display: none; }
    ${bar} .${NS}-modes button { padding: 0 10px; }
    ${bar} [data-act=overflow] { display: inline-flex; }
    ${bar} .${NS}-overflow {
      display: none; position: absolute; right: 12px; top: calc(100% + 6px);
      flex-direction: column; align-items: stretch; gap: 4px; padding: 6px; min-width: 168px;
      background: var(--ayna-panel, #121214); border: 1px solid var(--ayna-panel-line, rgba(255,255,255,.10));
      border-radius: 10px; box-shadow: 0 10px 28px rgba(0,0,0,.45);
    }
    ${bar} .${NS}-overflow.${NS}-open { display: flex; }
    ${bar} .${NS}-overflow button { justify-content: flex-start; }`;
  // A phone: the mark without the name, Tasks as its icon, Send as one word.
  const PHONE = (bar) => `
    ${bar} .${NS}-brand { font-size: 0; gap: 0; padding-right: 0; border-right: 0; }
    ${bar} [data-act=tasks] .${NS}-label, ${bar} .${NS}-long { display: none; }
    ${bar} { gap: 8px; }
    ${bar} button { padding: 0 10px; }`;
  const RAIL_W = `var(--ayna-rail-w, ${RAIL_AUTO})`;
  const state = {
    picking: true,
    target: null,
    pins: [],
    seq: 0,
    phase: 'comment',
    // What the mouse is over, and how many levels up from it we've walked.
    // Clicking often lands on a text node's span when you meant the card around
    // it, so ↑/↓ walk the tree the way devtools does.
    hoverBase: null,
    climb: 0,
    // Shift-click builds a set so one comment can cover several elements.
    selection: [],
    // 'comment' clicks to annotate, 'move' drags to reorder, 'browse' lets the
    // page behave normally. Persisted per-tab so walking A -> B -> C doesn't drop
    // you back into comment mode on every page and swallow your next link click.
    marquee: null,
    suppressClick: false,
    signIn: false,
    listenTimer: null,
    mode: (() => {
      try {
        return sessionStorage.getItem('ayna-mode') || 'comment';
      } catch {
        return 'comment';
      }
    })(),
    drag: null,
  };

  let holdingFrame = !!document.getElementById('ayna-reserve');
  const frameReady = { state: false, feed: false };

  // addInitScript runs at document-start, before <html> exists — build the UI only
  // once there is a document to attach it to.
  let hl = null;
  let bar = null;
  let tag = null;
  // The narrow-window drawer. Up here, not beside its functions: the bar is
  // drawn — and reads drawerOpen — long before execution reaches them.
  let scrim = null;
  let drawerOpen = false;
  // The open before/after, and the line said instead when there can't be one.
  let compare = null;
  let compareSaid = null;

  function start() {
  const css = document.createElement('style');
  css.setAttribute('data-ayna', '1');
  css.setAttribute('data-ayna-css', '');
  css.textContent = `
    .${NS}-hl {
      position: absolute; pointer-events: none; z-index: 2147483640;
      border: 2px solid var(--ayna-accent, #de9446); background: rgba(222,148,70,.14);
      border-radius: 3px;
    }
    /*
      Docked to the top edge, not floating over the bottom.

      This used to be a pill at bottom:20px, centred — directly on top of
      wherever the app keeps its own controls. On a canvas app that is the zoom
      and history buttons, so "I can't click anything" was literal: ayna's bar was
      covering them. It reported that exact fault in someone's UI and then
      committed it.

      Full width across the top, and the page is moved down to make room, so the
      bar covers nothing at all rather than covering something less important.
    */
    /*
      52px, the rail's header height too, so the two bottom edges meet in one
      line across the window instead of stepping down 15px at the rail's edge.
    */
    .${NS}-bar {
      position: fixed; z-index: 2147483647; left: var(--ayna-inset-left, 0px); right: 0; top: 0;
      display: flex; align-items: center; gap: 16px;
      flex-wrap: wrap; justify-content: center;
      min-height: var(--ayna-bar-min, 52px); box-sizing: border-box;
      background: var(--ayna-bar, #0d0d0f); color: var(--ayna-text, #f4f2ef); padding: 8px 16px;
      border-bottom: 1px solid var(--ayna-line, rgba(255,255,255,.075));
      font: 13px/1.4 -apple-system, system-ui, sans-serif;
      box-shadow: 0 1px 12px rgba(0,0,0,.18);
    }
    /* Left group, mode group, actions: the bar is a layout, not a queue. */
    .${NS}-bar > .${NS}-barside { display: flex; align-items: center; gap: 10px; flex: 1 1 0; }
    .${NS}-bar > .${NS}-baractions { justify-content: flex-end; }
    /*
      When the bar runs short, the hint gives way — never a button label.

      A 1000px window used to fold "Send to Claude" onto two lines, which made
      the bar 15px taller at that width and only that width, so dragging the
      window across it changed what the page had to be moved down by on every
      frame. The hint is the one thing on the bar that can be cut and still
      leave every control usable.
    */
    .${NS}-bar button { white-space: nowrap; }
    .${NS}-bar > .${NS}-barside:not(.${NS}-baractions) { min-width: 0; }
    /* A mark, the name, then a hairline before what the window is doing. */
    .${NS}-brand {
      display: inline-flex; align-items: center; gap: 8px; flex: none;
      padding-right: 12px; border-right: 1px solid var(--ayna-line, rgba(255,255,255,.075));
      font-weight: 700; letter-spacing: .01em; color: var(--ayna-text, #f4f2ef);
    }
    .${NS}-brand::before {
      content: ''; width: 8px; height: 8px; border-radius: 2px; background: var(--ayna-accent, #de9446);
    }
    .${NS}-hint { color: var(--ayna-muted, rgba(255,255,255,.62)); }
    .${NS}-hint.${NS}-warn { color: var(--ayna-warn, #e0a458); }
    .${NS}-bar .${NS}-hint { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    /* A segmented control: which mode is on is a fact, not something to infer. */
    /*
      No gap and no padding: the buttons tile the whole track.

      With a 2px gap and a 3px inset there were strips inside what reads as one
      control that belonged to no button, so sliding across it switched the
      cursor from hand to arrow at every edge — a cursor that vibrates. Rounded
      buttons left the same dead wedges at their corners, because hit-testing
      follows border-radius. So the buttons are square and tile the track, the
      rounded pill is drawn inside each one by ::before, and the track clips its
      own outer corners.
    */
    .${NS}-modes {
      display: flex; gap: 0; padding: 0; border-radius: 10px; overflow: hidden;
      background: color-mix(in srgb, var(--ayna-text, #f4f2ef) 4%, transparent); border: 1px solid var(--ayna-line, rgba(255,255,255,.075));
    }

    /* The crop leads the box: on a canvas it is the entire comment. */
    .${NS}-preview:empty { display: none; }
    .${NS}-preview {
      position: relative; margin-bottom: 10px; border-radius: 8px; overflow: hidden;
      background: var(--ayna-panel, #121214); border: 1px solid var(--ayna-panel-line, rgba(255,255,255,.10)); min-height: 34px;
      display: flex; align-items: center; justify-content: center;
      font-size: 12px; color: var(--ayna-dim, rgba(255,255,255,.46));
    }
    .${NS}-preview img { display: block; width: 100%; max-height: 150px; object-fit: contain; }
    .${NS}-cap {
      position: absolute; left: 6px; bottom: 6px; background: rgba(0,0,0,.72);
      color: #fff; font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 999px;
    }
    .${NS}-esc { margin-right: auto; font-size: 12px; color: var(--ayna-dim, rgba(255,255,255,.46)); }
    /* The verdict buttons appear at two sizes; the card is the comfortable one. */
    .${NS}-card .${NS}-ok, .${NS}-card .${NS}-no {
      height: auto; padding: 7px 14px; border-radius: 8px;
      font: 600 13px/1 -apple-system, system-ui, sans-serif;
    }
    /*
      The stream, on the page instead of in a terminal.

      Following a review used to mean watching a window and a terminal at once,
      so the person who wanted to stay on the page kept having to leave it. This
      is the same event stream, docked under the app, and it reserves its own
      space for the same reason the bar does: a panel that covers the thing you
      are reviewing is not a panel, it is an obstruction.
    */
    /*
      The palette is lifted from the trace viewer in
      disler/super-simple-software-factory: a near-black canvas, hairline grid,
      and one saturated colour per actor. It reads as an instrument rather than a
      chat window, which is what this is — and it matches the terminals this sits
      next to instead of fighting them.
    */
    /*
      A rail down the left, not a shelf across the bottom.

      Full width across the bottom cost a third of the page height to show six
      lines of text — the most expensive possible arrangement for a log that is
      mostly read out of the corner of an eye. A column is cheap: a page has
      horizontal room to spare and almost never has vertical room to spare, and
      lines of text are already a tall narrow shape.

      Translucent because the space is reserved, so what shows through is the
      page's own background rather than its content — enough to feel part of the
      app instead of a panel bolted onto it.
    */
    .${NS}-console {
      position: fixed; left: 0; top: 0; bottom: 0; z-index: 2147483646;
      /* See RAIL_AUTO: a share of the window, or whatever the edge was dragged to.
         border-box because the page is inset by this same expression: with the
         1px border outside the width, the rail covered the app's first pixel. */
      width: ${RAIL_W}; box-sizing: border-box;
      /*
        Translucent, and still dark over a white app.

        70% of a near-black over a WHITE page averages to mid-grey — which is
        exactly what a screenshot showed: a flat #4a4a4a slab down the left,
        reading as broken rather than as glass. Transparency alone cannot hold a
        dark rail over a light page; the blur is what makes it read as a pane
        with the app behind it instead of a grey fill.

        A backdrop blur does not fix it either: blurring a uniform white page
        returns white. So the tint is chosen from what is actually behind —
        see setRailTint. A dark app gets the asked-for ~30% see-through; a light
        one gets enough opacity to stay dark, because a grey slab is not glass.
      */
      background: color-mix(in srgb, var(--ayna-surface, #0a0a0b) var(--ayna-rail-tint, 88%), transparent);
      color: var(--ayna-text, #f4f2ef);
      border-right: 1px solid var(--ayna-line, rgba(255,255,255,.075));
      display: flex; flex-direction: column;
      /* Prose in the sans; monospace is kept for what is machine-shaped —
         times, ids, the round marker — the way a terminal UI uses it. */
      font: 13px/1.5 -apple-system, system-ui, sans-serif;
    }
    @supports (backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)) {
      .${NS}-console {
        -webkit-backdrop-filter: blur(22px) saturate(1.4);
        backdrop-filter: blur(22px) saturate(1.4);
      }
    }
    /*
      Collapsed to a spine: the live dot beside the icon, read like "● Activity"
      in the open header. Stacked in 34px, the dot floated above the icon as if
      it were a separate control; side by side needs 48.
    */
    .${NS}-console.${NS}-min { width: ${SPINE}; }
    .${NS}-console.${NS}-min .${NS}-console-title,
    .${NS}-console.${NS}-min .${NS}-agents { display: none; }
    .${NS}-console.${NS}-min .${NS}-console-head { padding: 8px 5px; gap: 5px; justify-content: center; flex-wrap: nowrap; }
    .${NS}-console.${NS}-min .${NS}-console-head .${NS}-spacer { display: none; }
    .${NS}-console.${NS}-min .${NS}-console-head [data-act=fold] { width: 26px; height: 26px; }
    /* The edge you drag to make it wider. Double-click puts it back. */
    .${NS}-grip {
      position: absolute; top: 0; bottom: 0; right: -4px; width: 8px; z-index: 1;
      cursor: col-resize; touch-action: none;
    }
    .${NS}-grip::after {
      content: ''; position: absolute; top: 0; bottom: 0; left: 3px; width: 2px;
      background: transparent; transition: background .15s;
    }
    .${NS}-grip:hover::after, .${NS}-grip.${NS}-dragging::after { background: var(--ayna-accent, #de9446); }
    .${NS}-console.${NS}-min .${NS}-grip { display: none; }
    /*
      The drawer opens from the bar's own left end, where the rail lives on a
      wide window — not from a button floating over the page. A floating button
      sat on whatever the app keeps at its bottom edge, which on a phone layout
      is its tab bar or its sticky call to action: ayna covering the app, the one
      thing the bar was moved to the top to stop doing.

      The status is a dot, not words: the bar already says "waiting" or
      "1 left to judge"; the dot only says the drawer has news.
    */
    .${NS}-bar [data-act=activity] { display: none; position: relative; width: var(--ayna-icon-tap, 36px); padding: 0; justify-content: center; }
    .${NS}-activity-dot {
      position: absolute; top: 5px; right: 5px; width: 7px; height: 7px; border-radius: 50%;
      display: none; box-shadow: 0 0 0 2px var(--ayna-bar, #0d0d0f);
    }
    .${NS}-bar[data-activity=ready] .${NS}-activity-dot { display: block; background: var(--ayna-you, #e8b478); }
    .${NS}-bar[data-activity=waiting] .${NS}-activity-dot {
      display: block; background: var(--ayna-live, #e0b978); animation: ${NS}-breathe 2.4s ease-in-out infinite;
    }
    .${NS}-bar[data-drawer=open] [data-act=activity] { background: color-mix(in srgb, var(--ayna-text, #f4f2ef) 10%, transparent); border-color: color-mix(in srgb, var(--ayna-text, #f4f2ef) 24%, transparent); }
    .${NS}-scrim { display: none; }
    /* Above the review markers, which otherwise show through it at full strength. */
    .${NS}-scrim { position: fixed; inset: 0; z-index: 2147483647; background: rgba(0,0,0,.45); }
    /*
      Narrow: no column, a drawer over the page, under the bar, from the left.
      --ayna-rail-inset is what the page's inset falls back to, so zeroing it
      here hands the page its full width with no script, at every frame of a
      resize.
    */
    @media (max-width: 899px) {
      :root { --ayna-rail-inset: 0px; }
      .${NS}-console { display: none; }
      .${NS}-console.${NS}-open {
        display: flex; z-index: 2147483647;
        top: var(--ayna-bar-h, 52px); bottom: 0; left: 0; width: min(380px, 86vw);
        background: var(--ayna-surface, #0a0a0b);
        box-shadow: 12px 0 32px rgba(0,0,0,.45);
      }
      .${NS}-console .${NS}-grip { display: none; }
      /* The drawer has nothing to fold into; the bar's Activity button, a tap beside it or Escape closes it. */
      .${NS}-console .${NS}-console-head [data-act=fold] { display: none; }
      .${NS}-bar [data-act=activity] { display: inline-flex; }
      .${NS}-bar .${NS}-brand { display: none; }
      .${NS}-scrim.${NS}-open { display: block; top: var(--ayna-bar-h, 52px); }
    }
    /* A phone: the comment box is a sheet along the bottom, the element still in view above it. */
    @media (max-width: 599px) {
      .${NS}-pop {
        left: 8px !important; right: 8px !important; top: auto !important; bottom: 8px !important;
        width: auto !important; max-width: none !important;
      }
    }
    /*
      As tall as the bar, measured rather than restated: the bar grows for a
      finger and for a long review, and a fixed number here left the two bottom
      edges a step apart whenever it did.
    */
    .${NS}-console-head {
      display: flex; align-items: center; align-content: center; gap: 7px; padding: 8px 14px; flex-wrap: wrap;
      min-height: var(--ayna-bar-h, 52px); box-sizing: border-box;
      border-bottom: 1px solid var(--ayna-line, rgba(255,255,255,.075)); flex: none;
      font: 600 12px/1.4 -apple-system, system-ui, sans-serif;
    }
    .${NS}-console-head .${NS}-dotlive {
      width: 7px; height: 7px; border-radius: 50%; background: var(--ayna-good, #7bc47f); flex: none;
    }
    .${NS}-console-head button {
      background: transparent; border: 0; color: var(--ayna-muted, rgba(255,255,255,.62)); cursor: pointer;
      font: inherit; padding: 2px 8px; border-radius: 6px;
    }
    .${NS}-console-head button:hover { background: var(--ayna-line, rgba(255,255,255,.075)); color: var(--ayna-text, #f4f2ef); }
    .${NS}-console-head .${NS}-spacer { margin-left: auto; }
    /* The fold is the Activity icon, not a word: square, with the hover of every head button. */
    .${NS}-console-head [data-act=fold] {
      width: 28px; height: 28px; padding: 0; display: grid; place-items: center; flex: none;
    }
    .${NS}-console-head [data-act=fold] svg { width: 16px; height: 16px; }
    .${NS}-console-head .${NS}-rail-dash {
      display: inline-flex; align-items: center; gap: 6px; height: var(--ayna-tap, 32px); padding: 0 11px; flex: none;
      border: 1px solid color-mix(in srgb, var(--ayna-text, #f4f2ef) 14%, transparent); border-radius: 8px;
      color: var(--ayna-text, #f4f2ef); font: 600 12px/1 -apple-system, system-ui, sans-serif;
    }
    .${NS}-console-head .${NS}-rail-dash:hover {
      background: color-mix(in srgb, var(--ayna-text, #f4f2ef) 6%, transparent);
      border-color: color-mix(in srgb, var(--ayna-text, #f4f2ef) 24%, transparent);
    }
    .${NS}-console-head .${NS}-rail-dash:focus-visible { outline: 2px solid var(--ayna-accent, #de9446); outline-offset: 2px; }
    .${NS}-console-head .${NS}-rail-dash svg { width: 14px; height: 14px; flex: none; }
    .${NS}-console.${NS}-min .${NS}-rail-dash { display: none; }
    /*
      Who is working takes a row of its own, under the title rather than
      between it and the fold. It comes after the fold in the markup; written
      before it, a full row of chips pushed the fold onto a third line.
    */
    .${NS}-agents { display: flex; gap: 4px; flex-wrap: wrap; align-items: center; flex: 1 1 100%; }
    .${NS}-agents:empty { display: none; }
    .${NS}-agent {
      display: inline-flex; align-items: center; gap: 6px;
      border: 1px solid var(--ayna-line, rgba(255,255,255,.075)); border-radius: 999px; padding: 1px 7px;
      font: 500 10.5px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace;
      color: var(--ayna-muted, rgba(255,255,255,.62));
    }
    .${NS}-agent i { width: 7px; height: 7px; border-radius: 2px; flex: none; }
    .${NS}-agent b { color: var(--ayna-text, #f4f2ef); font-weight: 600; }
    /* Running gets the pulse; idle is just outlined. Straight from the legend:
       queued, running, done are three readable states, not one. */
    .${NS}-agent.${NS}-busy { border-color: var(--ayna-live, #e0b978); }
    .${NS}-agent.${NS}-busy i { animation: ${NS}-pulse 2.4s ease-in-out infinite; }
    @keyframes ${NS}-pulse {
      0%, 100% { box-shadow: 0 0 2px rgba(224,185,120,.30); }
      50% { box-shadow: 0 0 9px rgba(224,185,120,.75); }
    }
    .${NS}-console-lines {
      overflow-y: auto; padding: 12px 14px; flex: 1 1 auto; min-height: 0;
    }
    /*
      Scoped to the rail. The task panel's empty state shares the class, and its
      later rule (18px 14px) won on source order, which put everything in an
      empty rail 14px further in than the header and the Earlier line.
    */
    .${NS}-console-lines > .${NS}-empty { padding: 4px 0 0; }
    .${NS}-empty p { margin: 0; }
    .${NS}-empty-lead {
      color: var(--ayna-muted, rgba(255,255,255,.62));
      font: 600 13px/1.5 -apple-system, system-ui, sans-serif;
    }
    .${NS}-empty dl {
      margin: 12px 0 0; display: grid; grid-template-columns: auto 1fr;
      gap: 6px 10px; align-items: baseline;
    }
    .${NS}-empty dt {
      color: var(--ayna-accent-text, var(--ayna-accent, #de9446));
      font: 600 12px/1.45 -apple-system, system-ui, sans-serif;
    }
    .${NS}-empty dd {
      margin: 0; color: var(--ayna-dim, rgba(255,255,255,.46));
      font: 12px/1.45 -apple-system, system-ui, sans-serif;
    }
    .${NS}-empty-foot {
      margin-top: 14px; padding-top: 10px;
      border-top: 1px solid var(--ayna-line, rgba(255,255,255,.075));
      color: var(--ayna-dim, rgba(255,255,255,.46));
      font: 12px/1.45 -apple-system, system-ui, sans-serif;
    }
    /* The past, in one line: how many windows came before, and what they left open. */
    .${NS}-earlier {
      display: flex; align-items: center; gap: 8px; flex: none;
      padding: 7px 14px; border-bottom: 1px solid var(--ayna-line, rgba(255,255,255,.075));
      color: var(--ayna-dim, rgba(255,255,255,.46));
      font: 11.5px/1.45 -apple-system, system-ui, sans-serif;
    }
    .${NS}-earlier[hidden], .${NS}-console.${NS}-min .${NS}-earlier { display: none; }
    .${NS}-earlier span { flex: 1; min-width: 0; }
    .${NS}-earlier button {
      /* The header's Hide uses the same side padding, so the two end on one edge. */
      flex: none; background: transparent; border: 0; padding: 1px 8px; border-radius: 6px; cursor: pointer;
      color: var(--ayna-muted, rgba(255,255,255,.62)); font: inherit;
    }
    .${NS}-earlier button:hover { background: var(--ayna-line, rgba(255,255,255,.075)); color: var(--ayna-text, #f4f2ef); }
    /*
      Let a line be a line.

      As a flex row with a wrapping text child, every entry cost two rows and a
      ragged gap — a log that is mostly glanced at should be dense, and a
      terminal is dense because its text simply flows. Inline, wrapping under
      itself, is both smaller and more familiar.
    */
    /*
      One rule, not two fighting.

      A flex row with fixed-width time and lane columns made sense across the
      bottom of a wide window; in a 216px rail it left the message a 60px gutter
      to wrap inside, one word per line. Text flows instead — which is what a
      terminal line has always been.
    */
    /*
      A conversation and an instrument, told apart.

      Every entry was the same 11.5px monospace line — time, lane, text — so
      "make the hook bigger" and "3 faults found" read as the same kind of thing,
      and the person's own words, inked amber, were the hardest line on the rail
      to read. Now what somebody said is prose under their name, and what
      happened is a step: a glyph, a title, the detail dimmed beneath it.

      The DOM order is unchanged — time, who, text — and the grid places it, so
      anything reading a line's first span still gets the text.
    */
    .${NS}-line {
      display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 8px;
      grid-template-areas: "who at" "text text";
      padding: 8px 0 4px; word-break: break-word;
    }
    .${NS}-line > b { grid-area: who; font: 600 12px/1.5 -apple-system, system-ui, sans-serif; }
    .${NS}-at {
      grid-area: at; align-self: center; font-style: normal;
      color: var(--ayna-dim, rgba(255,255,255,.46));
      font: 10.5px/1 ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    .${NS}-line > span { grid-area: text; color: var(--ayna-text, #f4f2ef); }
    .${NS}-line[data-lane=you] > b { color: var(--ayna-you, #e8b478); }
    .${NS}-line[data-lane=agent] > b { color: var(--ayna-agent, #c9a2e8); }
    /* Their words, set apart the way a quoted message is — not recoloured. */
    .${NS}-line[data-kind=you] > span {
      margin-top: 4px; padding: 7px 10px; border-radius: 8px;
      background: color-mix(in srgb, var(--ayna-text, #f4f2ef) 4.5%, transparent);
      border: 1px solid var(--ayna-panel-line, rgba(255,255,255,.10));
    }
    /* The same speaker again is a new paragraph, not a new header. */
    .${NS}-line.${NS}-cont { grid-template-areas: "text text"; padding-top: 2px; }
    .${NS}-line.${NS}-cont > b,
    .${NS}-line.${NS}-cont > .${NS}-at { display: none; }

    .${NS}-line[data-step] {
      grid-template-columns: 14px minmax(0, 1fr); column-gap: 10px;
      grid-template-areas: "glyph text" "glyph detail";
      padding: 8px 0; margin-top: 4px;
      border-top: 1px solid var(--ayna-line, rgba(255,255,255,.075));
    }
    .${NS}-line[data-step] + .${NS}-line[data-step] { margin-top: 0; }
        .${NS}-line[data-step] > b {
      grid-area: glyph; text-align: center;
      color: var(--ayna-dim, rgba(255,255,255,.46));
      font: 600 12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    /* A step's time is in its tooltip; on every row it was 40px of "00:00". */
    .${NS}-line[data-step] > .${NS}-at { display: none; }
    .${NS}-line[data-step] > span { font-weight: 500; font-size: 12.5px; }
    .${NS}-line[data-step] > small {
      grid-area: detail; color: var(--ayna-dim, rgba(255,255,255,.46));
      font: 11.5px/1.45 -apple-system, system-ui, sans-serif;
    }
    .${NS}-line[data-tone=good] > b { color: var(--ayna-good, #7bc47f); }
    .${NS}-line[data-tone=warn] > b { color: var(--ayna-warn, #e0a458); }
    .${NS}-line[data-tone=live] > b { color: var(--ayna-live, #e0b978); }
    /* The gate is the answer to "is it actually fixed?" — it gets to be loud. */
    .${NS}-line[data-kind=gate][data-tone=warn] > span { color: var(--ayna-warn, #e0a458); }

    /*
      A round, from its first note to its verdict.

      The corner says whose move it is, in the colour of whoever owes it: the
      user's amber when it is their turn, the live pulse while Claude works.
      Inside, every line is signed — You, Claude, ayna — in that lane's colour,
      so a measurement never reads like an instruction.
    */
    .${NS}-round {
      margin: 0 0 12px; border-radius: 10px;
      border: 1px solid var(--ayna-panel-line, rgba(255,255,255,.10));
      background: color-mix(in srgb, var(--ayna-text, #f4f2ef) 2.5%, transparent);
    }
    .${NS}-round-head {
      display: flex; align-items: center; gap: 8px; padding: 8px 10px; min-height: var(--ayna-row-tap, 0);
      border-bottom: 1px solid var(--ayna-line, rgba(255,255,255,.075));
      font: 600 12px/1.4 -apple-system, system-ui, sans-serif;
    }
    .${NS}-round-head .${NS}-at { font-weight: 400; }
    .${NS}-round-head { cursor: pointer; user-select: none; border-radius: 10px 10px 0 0; }
    .${NS}-round-head:hover { background: color-mix(in srgb, var(--ayna-text, #f4f2ef) 3%, transparent); }
    .${NS}-round-head:focus-visible { outline: 2px solid var(--ayna-accent, #de9446); outline-offset: -2px; }
    .${NS}-chev {
      flex: none; width: 6px; height: 6px; margin: 0 2px 3px 1px;
      border-right: 1.5px solid var(--ayna-dim, rgba(255,255,255,.46));
      border-bottom: 1.5px solid var(--ayna-dim, rgba(255,255,255,.46));
      transform: rotate(45deg); transition: transform .15s;
    }
    .${NS}-round[data-folded] .${NS}-chev { transform: rotate(-45deg); margin-bottom: 0; }
    .${NS}-round-sum {
      display: none; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      color: var(--ayna-dim, rgba(255,255,255,.46)); font: 400 11.5px/1.4 -apple-system, system-ui, sans-serif;
    }
    .${NS}-round-head b, .${NS}-round-head .${NS}-at { flex: none; white-space: nowrap; }
    .${NS}-round[data-folded] .${NS}-round-sum { display: inline; flex: 1 1 auto; }
    /* Folded, the line is for what the round held; its time is inside. */
    .${NS}-round[data-folded] .${NS}-round-head .${NS}-at { display: none; }
    .${NS}-round[data-folded] .${NS}-round-head { border-bottom-color: transparent; border-radius: 10px; }
    .${NS}-round[data-folded] .${NS}-round-body,
    .${NS}-round[data-folded] .${NS}-round-acts { display: none; }
    .${NS}-pill {
      margin-left: auto; padding: 1px 8px; border-radius: 999px; white-space: nowrap;
      border: 1px solid currentColor; color: var(--ayna-dim, rgba(255,255,255,.46));
      font: 600 10.5px/1.5 -apple-system, system-ui, sans-serif;
    }
    .${NS}-round[data-state=waiting] .${NS}-pill { color: var(--ayna-live, #e0b978); animation: ${NS}-breathe 2.4s ease-in-out infinite; }
    .${NS}-round[data-state=ready] .${NS}-pill { color: var(--ayna-you, #e8b478); }
    .${NS}-round[data-state=approved] .${NS}-pill { color: var(--ayna-good, #7bc47f); }
    .${NS}-round[data-state=sentback] .${NS}-pill { color: var(--ayna-warn, #e0a458); }
    .${NS}-round[data-state=ready] { border-color: color-mix(in srgb, var(--ayna-you, #e8b478) 45%, transparent); }
    @keyframes ${NS}-breathe { 50% { opacity: .55; } }
    @media (prefers-reduced-motion: reduce) {
      .${NS}-round[data-state=waiting] .${NS}-pill { animation: none; }
    }
    .${NS}-round-body { padding: 0 10px 4px; }
    .${NS}-round-body:empty { display: none; }
    .${NS}-round-note {
      margin: 0; padding: 6px 0; color: var(--ayna-dim, rgba(255,255,255,.46));
      font: 11.5px/1.45 -apple-system, system-ui, sans-serif;
      border-top: 1px solid var(--ayna-line, rgba(255,255,255,.075));
    }
    .${NS}-round-note:first-child { border-top: 0; }
    .${NS}-item {
      display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 8px;
      grid-template-areas: "who at" "text text" "detail detail" "extra extra";
      padding: 7px 0; word-break: break-word;
      border-top: 1px solid var(--ayna-line, rgba(255,255,255,.075));
    }
    .${NS}-item:first-child { border-top: 0; }
    .${NS}-item > b { grid-area: who; font: 600 11.5px/1.5 -apple-system, system-ui, sans-serif; }
    .${NS}-item[data-lane=you] > b { color: var(--ayna-you, #e8b478); }
    .${NS}-item[data-lane=agent] > b { color: var(--ayna-agent, #c9a2e8); }
    .${NS}-item[data-lane=ayna] > b { color: var(--ayna-ayna, #79d4c0); }
    .${NS}-item > .${NS}-at { grid-area: at; align-self: center; }
    .${NS}-item > span { grid-area: text; color: var(--ayna-text, #f4f2ef); font: 12.5px/1.45 -apple-system, system-ui, sans-serif; }
    .${NS}-item[data-tone=good] > span { color: var(--ayna-good, #7bc47f); }
    .${NS}-item[data-tone=warn] > span { color: var(--ayna-warn, #e0a458); }
    .${NS}-item > small {
      grid-area: detail; color: var(--ayna-dim, rgba(255,255,255,.46));
      font: 11.5px/1.45 -apple-system, system-ui, sans-serif;
    }
    .${NS}-crop {
      grid-area: extra; display: block; margin-top: 6px; max-width: 100%; max-height: 56px;
      object-fit: contain; object-position: left; border-radius: 4px;
      border: 1px solid var(--ayna-line, rgba(255,255,255,.075));
    }
    .${NS}-round-body > .${NS}-line:first-child { border-top: 0; margin-top: 0; }
    .${NS}-files { grid-area: extra; margin-top: 6px; display: flex; flex-direction: column; gap: 2px; }
    .${NS}-file {
      display: flex; align-items: baseline; gap: 8px; width: 100%; text-align: left; cursor: pointer;
      background: transparent; border: 0; border-radius: 5px; padding: 3px 6px; margin: 0 -6px;
      color: var(--ayna-text, #f4f2ef); font: 11.5px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    .${NS}-file:hover { background: var(--ayna-line, rgba(255,255,255,.075)); }
    .${NS}-file span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .${NS}-file em { flex: none; font-style: normal; color: var(--ayna-dim, rgba(255,255,255,.46)); }
    .${NS}-file ins { text-decoration: none; color: var(--ayna-good, #7bc47f); margin-left: 6px; }
    .${NS}-file del { text-decoration: none; color: var(--ayna-bad, #e0685f); margin-left: 6px; }
    .${NS}-diff {
      margin: 2px 0 6px; padding: 6px 8px; border-radius: 6px; background: var(--ayna-well, rgba(0,0,0,.32));
      font: 11px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace;
      white-space: pre-wrap; word-break: break-all; color: var(--ayna-muted, rgba(255,255,255,.62));
    }
    .${NS}-diff [data-t="+"] { color: var(--ayna-good, #7bc47f); }
    .${NS}-diff [data-t="-"] { color: var(--ayna-bad, #e0685f); }
    .${NS}-diff [data-t="…"] { color: var(--ayna-dim, rgba(255,255,255,.46)); }
    .${NS}-file.${NS}-gone span { text-decoration: line-through; color: var(--ayna-dim, rgba(255,255,255,.46)); }
    .${NS}-round[data-state=undone] .${NS}-pill { color: var(--ayna-muted, rgba(255,255,255,.62)); }
    .${NS}-round-acts {
      display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 8px 10px;
      border-top: 1px solid var(--ayna-line, rgba(255,255,255,.075));
    }
    .${NS}-round-acts button {
      background: transparent; cursor: pointer; border-radius: 6px; padding: 3px 9px;
      border: 1px solid var(--ayna-panel-line, rgba(255,255,255,.10));
      color: var(--ayna-muted, rgba(255,255,255,.62)); font: 600 11.5px/1.4 -apple-system, system-ui, sans-serif;
    }
    .${NS}-round-acts button:hover { color: var(--ayna-text, #f4f2ef); border-color: var(--ayna-muted, rgba(255,255,255,.62)); }
    .${NS}-round-acts button[data-act=undo-confirm] { color: var(--ayna-warn, #e0a458); border-color: currentColor; }
    /* The way to see the change leads; the way to take it back stays quiet. */
    .${NS}-round-acts button[data-act=compare-round] {
      display: inline-flex; align-items: center; gap: 6px; border-color: transparent;
      background: var(--ayna-accent, #de9446); color: var(--ayna-on-accent, #0a0a0a);
    }
    .${NS}-round-acts button[data-act=compare-round]:hover { color: var(--ayna-on-accent, #0a0a0a); border-color: transparent; filter: brightness(1.08); }
    .${NS}-round-acts button[data-act=compare-round] svg { width: 13px; height: 13px; flex: none; }
    .${NS}-round-acts button:disabled { opacity: .5; cursor: default; }
    .${NS}-round-acts span { flex: 1 1 100%; color: var(--ayna-warn, #e0a458); font: 11.5px/1.45 -apple-system, system-ui, sans-serif; }
    .${NS}-round-acts span:empty { display: none; }
    /*
      Neon, in the sense that matters: saturated ink on near-black.

      The instinct is to reach for a halo, and a coloured glow on a dark surface
      is the single most reliable tell of a generated interface — impeccable has
      a rule for it and ayna's own chrome was caught by that rule once already.
      Full-chroma text on a dark ground reads as neon without it, and stays
      readable, which a glow actively works against.
    */
    .${NS}-console { text-shadow: none; }
    /* Anchored to the bottom centre: near the element without covering it, and
       in the same place every time so the eye stops hunting for it. */
    .${NS}-preview-bar {
      position: fixed; z-index: 2147483647; left: 50%; bottom: 24px;
      transform: translateX(-50%); display: flex; align-items: center; gap: 8px;
      background: var(--ayna-bar, #0d0d0f); color: var(--ayna-text, #f4f2ef);
      border: 1px solid var(--ayna-line, rgba(255,255,255,.075)); border-radius: 999px;
      padding: 7px 9px 7px 15px;
      font: 600 12px/1 -apple-system, system-ui, sans-serif;
      box-shadow: 0 3px 10px rgba(0,0,0,.35);
    }
    .${NS}-preview-bar button {
      border: 0; border-radius: 999px; padding: 6px 12px; cursor: pointer;
      font: inherit; background: color-mix(in srgb, var(--ayna-text, #f4f2ef) 8%, transparent); color: var(--ayna-text, #f4f2ef);
    }
    .${NS}-preview-bar button[data-act=prev],
    .${NS}-preview-bar button[data-act=next] { padding: 6px 10px; }
    .${NS}-preview-bar .${NS}-ok { background: var(--ayna-good, #7bc47f); color: var(--ayna-on-good, #0a0a0a); }
    .${NS}-preview-bar .${NS}-no { background: color-mix(in srgb, var(--ayna-text, #f4f2ef) 8%, transparent); color: var(--ayna-text, #f4f2ef); }
    /*
      One box, the send inside it.

      An input over a full-width orange bar was two controls for one act, and
      the bar was the loudest thing on the rail whether or not there was
      anything to send. The arrow only lights once there is.
    */
    .${NS}-console-say { flex: none; padding: 10px 14px 12px; border-top: 1px solid var(--ayna-line, rgba(255,255,255,.075)); }
    .${NS}-say-box {
      display: flex; align-items: center; gap: 6px; padding: 4px 4px 4px 12px;
      background: var(--ayna-well, rgba(0,0,0,.32)); border-radius: 10px;
      border: 1px solid var(--ayna-panel-line, rgba(255,255,255,.10));
    }
    .${NS}-say-box:focus-within { border-color: var(--ayna-you, #e8b478); }
    .${NS}-console-say input {
      flex: 1; min-width: 0; background: transparent; border: 0; outline: none; padding: 6px 0;
      color: var(--ayna-text, #f4f2ef); font: 13px/1.4 -apple-system, system-ui, sans-serif;
    }
    .${NS}-console-say input::placeholder { color: var(--ayna-dim, rgba(255,255,255,.46)); }
    .${NS}-console-say button {
      flex: none; width: 30px; height: 30px; border: 0; border-radius: 7px; cursor: pointer;
      display: grid; place-items: center;
      background: var(--ayna-accent, #de9446); color: var(--ayna-on-accent, #0a0a0a);
      font: 600 15px/1 -apple-system, system-ui, sans-serif;
    }
    .${NS}-console-say input:placeholder-shown + button {
      background: color-mix(in srgb, var(--ayna-text, #f4f2ef) 8%, transparent); color: var(--ayna-dim, rgba(255,255,255,.46)); cursor: default;
    }
    .${NS}-console.${NS}-min .${NS}-console-lines,
    .${NS}-console.${NS}-min .${NS}-console-say { display: none; }
    /*
      One button shape for the whole bar: 32px, 8px corners. The fill says what
      kind it is — the accent for the one action that moves the round on, an
      outline for everything that only opens or switches something.
    */
    .${NS}-bar button {
      display: inline-flex; align-items: center; gap: 7px; height: var(--ayna-tap, 32px); box-sizing: border-box;
      font: inherit; font-weight: 600; border: 1px solid transparent; border-radius: 8px;
      padding: 0 14px; cursor: pointer; background: var(--ayna-accent, #de9446);
      color: var(--ayna-on-accent, #0a0a0a);
      transition: background-color .15s, border-color .15s, color .15s, filter .15s;
    }
    .${NS}-bar button:hover { filter: brightness(1.08); }
    .${NS}-bar button:focus-visible { outline: 2px solid var(--ayna-accent, #de9446); outline-offset: 2px; }
    .${NS}-bar button svg { width: 14px; height: 14px; flex: none; }
    .${NS}-bar [data-act=overflow] { display: none; font-size: 16px; letter-spacing: .05em; }
    .${NS}-overflow { display: contents; }
    .${NS}-bar [data-act=compare][hidden] { display: none; }
    /*
      After the generic rule on purpose: same specificity, so source order
      decides. Written above it, every unselected mode inherited the primary blue,
      and the bar showed four buttons all claiming to be the main action.
    */
    /*
      The mode that is on is a raised pill with full-strength ink and its icon
      lit in the accent; the others are muted until hovered.

      It used to be an ivory pill inked with --ayna-on-accent, which is the ink
      for the orange, not for ivory. Whenever that came out white — as it did
      for ayna's own accent — the selected mode had no visible label at all.
    */
    .${NS}-modes button {
      position: relative; isolation: isolate; height: var(--ayna-mode-tap, 34px); min-width: var(--ayna-mode-min, 0);
      padding: 0 13px; gap: 6px; justify-content: center;
      border: 0; border-radius: 0; background: transparent;
      color: var(--ayna-muted, rgba(255,255,255,.62)); font-weight: 600;
    }
    .${NS}-modes button::before {
      content: ''; position: absolute; inset: 3px 1px; z-index: -1; border-radius: 7px;
      background: transparent; transition: background-color .15s;
    }
    .${NS}-modes button:first-child::before { left: 3px; }
    .${NS}-modes button:last-child::before { right: 3px; }
    .${NS}-modes button svg { width: 14px; height: 14px; flex: none; }
    /*
      Short of room, the modes keep their icons and drop their words — the
      names stay as tooltips and accessible labels. Wrapping onto a second row
      costs the page 40px of height and moves it while the window is dragged.
    */
    .${NS}-bar { container-type: inline-size; }
    /*
      Below this a hint only fits as "Click …", which says nothing. "Sent —
      waiting for Claude" is not a hint but the window's state, so it stays and
      shortens with an ellipsis instead.
    */
    @container (max-width: 820px) { ${QUIET(`.${NS}-bar`)} }
    @container (max-width: 600px) { ${COMPACT(`.${NS}-bar`)} }
    @container (max-width: 460px) { ${PHONE(`.${NS}-bar`)} }
    /* The same forms, chosen by fitBar when the widths above guessed wrong. */
    ${QUIET(`.${NS}-bar[data-crowded]`)}
    ${COMPACT(`.${NS}-bar[data-crowded="2"]`)} ${COMPACT(`.${NS}-bar[data-crowded="3"]`)}
    ${PHONE(`.${NS}-bar[data-crowded="3"]`)}
    .${NS}-modes button:hover { background: transparent; color: var(--ayna-text, #f4f2ef); filter: none; }
    .${NS}-modes button:hover::before { background: color-mix(in srgb, var(--ayna-text, #f4f2ef) 6%, transparent); }
    .${NS}-modes button.${NS}-on { color: var(--ayna-text, #f4f2ef); }
    .${NS}-modes button.${NS}-on::before {
      background: color-mix(in srgb, var(--ayna-text, #f4f2ef) 12%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ayna-text, #f4f2ef) 10%, transparent), 0 1px 2px rgba(0,0,0,.45);
    }
    .${NS}-modes button:focus-visible { outline-offset: -2px; }
    .${NS}-modes button.${NS}-on svg { color: var(--ayna-accent-text, var(--ayna-accent, #de9446)); }
    /* A count on a button is a chip, not a "· 2" tacked onto its label. */
    .${NS}-chip {
      display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box;
      min-width: 18px; height: 18px; padding: 0 5px; border-radius: 999px;
      background: color-mix(in srgb, var(--ayna-text, #f4f2ef) 12%, transparent); color: var(--ayna-text, #f4f2ef); font: 600 11px/1 -apple-system, system-ui, sans-serif;
    }
    /* What is left to judge is the one thing to read in review, so it gets the colour. */
    .${NS}-progress {
      font-weight: 600; color: var(--ayna-you, #e8b478); white-space: nowrap;
      padding: 4px 12px; border-radius: 999px;
      background: color-mix(in srgb, var(--ayna-you, #e8b478) 10%, transparent);
      border: 1px solid color-mix(in srgb, var(--ayna-you, #e8b478) 28%, transparent);
    }
    .${NS}-progress:empty { display: none; }
    .${NS}-progress.${NS}-done {
      color: var(--ayna-good, #7bc47f);
      background: color-mix(in srgb, var(--ayna-good, #7bc47f) 10%, transparent);
      border-color: color-mix(in srgb, var(--ayna-good, #7bc47f) 30%, transparent);
    }
    .${NS}-warn { color: var(--ayna-warn, #e0a458); }
    .${NS}-tag {
      position: absolute; z-index: 2147483641; pointer-events: none;
      background: var(--ayna-accent, #de9446); color: var(--ayna-on-accent, #0a0a0a);
      border-radius: 4px; padding: 2px 7px;
      font: 500 12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace;
      white-space: nowrap; box-shadow: 0 2px 6px rgba(0,0,0,.2);
    }
    .${NS}-tag b { font-weight: 700; }
    .${NS}-tag i { font-style: normal; opacity: .75; margin-left: 8px; }
    .${NS}-ink {
      position: fixed; inset: 0; z-index: 2147483641; pointer-events: none;
    }
    .${NS}-marquee {
      position: absolute; z-index: 2147483641; pointer-events: none;
      border: 2px dashed var(--ayna-accent, #de9446); background: rgba(222,148,70,.12); border-radius: 3px;
      display: flex; align-items: flex-end; justify-content: flex-end; padding: 4px;
      font: 600 11px/1 ui-monospace, SFMono-Regular, Menlo, monospace; color: #fff;
    }
    /* The readout has to stay legible over whatever is underneath it. */
    .${NS}-marquee::first-line { color: #fff; }
    .${NS}-marquee { text-shadow: 0 1px 2px rgba(0,0,0,.6); }
    .${NS}-drop {
      position: absolute; z-index: 2147483642; pointer-events: none;
      background: var(--ayna-warn, #e0a458); border-radius: 2px;
      box-shadow: 0 0 0 2px rgba(245,158,11,.25);
    }
    .${NS}-picked {
      position: absolute; pointer-events: none; z-index: 2147483639;
      border: 2px dashed var(--ayna-warn, #e0a458); background: rgba(222,148,70,.12); border-radius: 3px;
    }
    /*
      Disabled is neutral, not a faded accent. Dimming the orange to 40% left a
      brown slab with brown text — unreadable, and still shaped like the main
      action. Now it is plainly a button that is not ready yet, and says so.
    */
    .${NS}-bar button:disabled {
      background: color-mix(in srgb, var(--ayna-text, #f4f2ef) 5%, transparent); color: var(--ayna-dim, rgba(255,255,255,.46));
      border-color: var(--ayna-line, rgba(255,255,255,.075)); cursor: not-allowed; filter: none;
    }
    .${NS}-bar button.${NS}-ghost {
      background: transparent; color: var(--ayna-text, #f4f2ef); border-color: color-mix(in srgb, var(--ayna-text, #f4f2ef) 14%, transparent);
    }
    .${NS}-bar button.${NS}-ghost:hover { background: color-mix(in srgb, var(--ayna-text, #f4f2ef) 6%, transparent); border-color: color-mix(in srgb, var(--ayna-text, #f4f2ef) 24%, transparent); filter: none; }
    /* Ending things is always available and never the loudest thing on the bar. */
    .${NS}-bar button.${NS}-quiet { background: transparent; color: var(--ayna-muted, rgba(255,255,255,.62)); }
    .${NS}-bar button.${NS}-quiet:hover { background: color-mix(in srgb, var(--ayna-text, #f4f2ef) 6%, transparent); color: var(--ayna-text, #f4f2ef); filter: none; }
    .${NS}-spin {
      width: 13px; height: 13px; border-radius: 50%; display: inline-block;
      border: 2px solid var(--ayna-line, rgba(255,255,255,.075)); border-top-color: var(--ayna-you, #e8b478);
      animation: ${NS}-rot .7s linear infinite;
    }
    @keyframes ${NS}-rot { to { transform: rotate(360deg); } }
    .${NS}-pop {
      position: fixed; z-index: 2147483646; width: 350px; max-width: calc(100vw - 16px); box-sizing: border-box;
      /* The panels follow the app too: a white card in a black UI is ayna
         announcing itself rather than fitting in. */
      background: var(--ayna-panel, #121214); color: var(--ayna-panel-text, #f4f2ef);
      border-radius: 12px; padding: 14px;
      box-shadow: 0 6px 20px rgba(0,0,0,.55); border: 1px solid var(--ayna-panel-line, rgba(255,255,255,.10));
      font: 13px/1.5 -apple-system, system-ui, sans-serif;
      display: flex; flex-direction: column; gap: 0;
    }
    /* The body scrolls; the buttons never do. A row that can be pushed out of
       reach is a row you cannot click. */
    .${NS}-body { overflow: auto; min-height: 0; }
    .${NS}-pop textarea {
      width: 100%; min-height: 78px; resize: vertical; padding: 9px; box-sizing: border-box;
      color: var(--ayna-panel-text, #f4f2ef);
      border: 1px solid var(--ayna-panel-line, rgba(255,255,255,.10)); border-radius: 8px; font: inherit;
      background: var(--ayna-panel, #121214);
    }
    .${NS}-pop textarea:focus { outline: 2px solid var(--ayna-accent, #de9446); outline-offset: -1px; }
    /*
      A footnote, not a field. Boxed and grey at the top of the panel it read as
      an input you were meant to fill in, and it occupied the line the crop should
      have had.
    */
    .${NS}-sel {
      font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--ayna-dim, rgba(255,255,255,.46));
      margin-top: 8px; word-break: break-all; max-height: 30px; overflow: hidden;
    }
    .${NS}-sel:empty { display: none; }
    .${NS}-hint { color: var(--ayna-dim, rgba(255,255,255,.46)); font-size: 12px; margin: 8px 0; }
    .${NS}-acts {
      display: flex; flex-wrap: wrap; gap: 4px; margin: 10px 0 2px;
      padding-top: 10px; border-top: 1px solid var(--ayna-panel-line, rgba(255,255,255,.10));
    }
    .${NS}-act {
      font: 500 11.5px/1 -apple-system, system-ui, sans-serif;
      padding: 6px 10px; border-radius: 999px; cursor: pointer;
      background: transparent; color: var(--ayna-muted, rgba(255,255,255,.62));
      border: 1px solid var(--ayna-panel-line, rgba(255,255,255,.10));
    }
    /* The one warm fill that is legitimate: it marks state, not a surface. */
    .${NS}-act:hover {
      color: var(--ayna-text, #f4f2ef);
      border-color: var(--ayna-accent, #de9446);
      background: rgba(222,148,70,.12);
    }
    .${NS}-act[data-busy] { opacity: .55; pointer-events: none; }
    .${NS}-attach { color: var(--ayna-accent-text, var(--ayna-accent, #de9446)); text-decoration: underline; cursor: pointer; }
    .${NS}-pop.${NS}-dragover { outline: 2px dashed var(--ayna-accent, #de9446); outline-offset: 3px; }
    .${NS}-thumbs { display: flex; gap: 6px; flex-wrap: wrap; margin: 8px 0; }
    .${NS}-auto { position: relative; display: inline-flex; }
    .${NS}-auto b {
      position: absolute; left: 2px; bottom: 2px; font-size: 8px; font-weight: 700;
      letter-spacing: .06em; text-transform: uppercase; color: #fff;
      background: var(--ayna-good, #7bc47f); border-radius: 3px; padding: 1px 3px;
    }
    .${NS}-thumbs img {
      width: 48px; height: 48px; object-fit: cover;
      border-radius: 6px; border: 1px solid var(--ayna-panel-line, rgba(255,255,255,.10));
    }
    .${NS}-row {
      /* Centred, so "Esc to cancel" reads on the buttons' line rather than
         hanging from the top of a box stretched to their height. */
      display: flex; gap: 8px; justify-content: flex-end; align-items: center; margin-top: 10px;
      flex: none;  /* pinned: the action row is never scrolled away */
    }
    .${NS}-row button {
      font: inherit; font-weight: 600; border-radius: 8px; padding: 7px 13px; cursor: pointer;
    }
    .${NS}-save {
      background: var(--ayna-accent, #de9446); color: var(--ayna-on-accent, #0a0a0a);
      border: 1px solid var(--ayna-accent, #de9446);
    }
    .${NS}-cancel {
      background: transparent; color: var(--ayna-panel-text, #f4f2ef);
      border: 1px solid var(--ayna-panel-line, rgba(255,255,255,.10));
    }
    /*
      A comment you have just filed is not a warning.

      This pin was amber, the same colour the review phase uses for work that
      still needs attention, so a page you had simply annotated looked like a page
      full of problems. Amber and red stay reserved for the states that mean
      something is wrong; recording a note is neutral.
    */
    .${NS}-pin {
      position: absolute; z-index: 2147483645; width: 24px; height: 24px;
      border-radius: 999px 999px 999px 2px; background: var(--ayna-accent, #de9446);
      color: var(--ayna-on-accent, #0a0a0a);
      font: 700 12px/24px -apple-system, system-ui, sans-serif; text-align: center;
      box-shadow: 0 2px 8px rgba(0,0,0,.3); cursor: pointer; user-select: none;
    }
    /* Hover is where it says what clicking will do: remove it. */
    .${NS}-pin:hover:not(:has(.${NS}-pin-edit:hover)) { background: var(--ayna-bad, #e0685f); color: var(--ayna-on-bad, #0a0a0a); }
    .${NS}-rev {
      position: absolute; z-index: 2147483638; pointer-events: none;
      /*
        Awaiting a verdict is not a warning.

        Every marker was amber — border and wash — so a page where three changes
        were simply waiting to be looked at read as a page with three problems,
        and the colour carried no information because everything had it. Amber and
        red now mean what they say. Blue means "your turn".
      */
      border: 2px solid var(--ayna-accent, #de9446); background: rgba(59,130,246,.07);
      border-radius: 4px; transition: border-color .2s, background-color .2s;
    }
    .${NS}-rev[data-status=approved] { border-color: var(--ayna-good, #7bc47f); background: rgba(123,196,127,.10); }
    .${NS}-rev[data-status=in_progress] { border-color: var(--ayna-you, #e8b478); background: rgba(232,180,120,.10); }
    .${NS}-rev[data-status=proposed] { border-color: var(--ayna-agent, #c9a2e8); background: rgba(201,162,232,.10); border-style: dashed; }
    .${NS}-rev[data-status=rejected] { border-color: var(--ayna-bad, #e0685f); background: rgba(239,68,68,.10); }
    .${NS}-revbar {
      position: absolute; z-index: 2147483644; display: flex; align-items: center; gap: 4px;
      padding: 3px; border-radius: 999px; background: var(--ayna-bar, #0d0d0f);
      box-shadow: 0 4px 14px rgba(0,0,0,.32); user-select: none;
      font: 600 11px/1 -apple-system, system-ui, sans-serif;
    }
    .${NS}-revpin {
      min-width: 20px; height: 20px; padding: 0 7px; border-radius: 999px;
      background: var(--ayna-accent, #de9446); color: var(--ayna-on-accent, #0a0a0a); display: flex; align-items: center;
      justify-content: center; cursor: pointer; white-space: nowrap;
    }
    .${NS}-revpin[data-status=approved], .${NS}-revpin[data-status=resolved] { background: var(--ayna-good, #7bc47f); color: var(--ayna-on-good, #0a0a0a); }
    .${NS}-revpin[data-status=rejected] { background: var(--ayna-bad, #e0685f); color: var(--ayna-on-bad, #0a0a0a); }
    .${NS}-revbar button {
      border: 0; border-radius: 999px; height: 20px; padding: 0 9px; cursor: pointer;
      font: inherit; white-space: nowrap;
    }
    /*
      One colour per meaning. "Looks right" was green on the inline bar and blue
      in the card that opens from it — the same decision painted two ways
      depending on where you happened to click.
    */
    .${NS}-ok { background: var(--ayna-good, #7bc47f); color: var(--ayna-on-good, #0a0a0a); }
    .${NS}-no { background: color-mix(in srgb, var(--ayna-text, #f4f2ef) 8%, transparent); color: var(--ayna-text, #f4f2ef); }
    .${NS}-ok:hover { background: #166534; }
    .${NS}-no:hover { background: var(--ayna-bad, #e0685f); color: var(--ayna-on-bad, #0a0a0a); }
    .${NS}-panel {
      position: fixed; z-index: 2147483646; right: 16px; width: 340px;
      max-width: calc(100vw - 32px);
      background: var(--ayna-panel, var(--ayna-bar, #0d0d0f)); color: var(--ayna-panel-text, #e8eaf0);
      border: 1px solid var(--ayna-panel-line, #2a3140); border-radius: 14px;
      box-shadow: 0 3px 8px rgba(0,0,0,.30); display: flex; flex-direction: column;
      font: 13px/1.5 -apple-system, system-ui, sans-serif; overflow: hidden;
    }
    .${NS}-panel-head {
      display: flex; align-items: center; gap: 8px; padding: 12px 14px; flex: none;
      border-bottom: 1px solid var(--ayna-panel-line, #2a3140); font-weight: 600;
    }
    .${NS}-panel-head button {
      margin-left: auto; background: transparent; border: 0; color: var(--ayna-muted, #8b93a7);
      font: inherit; cursor: pointer; padding: 2px 6px;
    }
    /* The way out to every page's work; the close button sits right beside it. */
    .${NS}-panel-head .${NS}-panel-dash {
      color: var(--ayna-accent-text, var(--ayna-accent, #de9446)); font-size: 12px; font-weight: 600; border-radius: 6px;
    }
    .${NS}-panel-head .${NS}-panel-dash:hover { background: color-mix(in srgb, var(--ayna-text, #f4f2ef) 6%, transparent); }
    .${NS}-panel-head .${NS}-panel-dash + button { margin-left: 2px; }
    .${NS}-rail-dash[data-busy], .${NS}-panel-dash[data-busy] { opacity: .6; cursor: progress; }
    .${NS}-panel-list { overflow: auto; min-height: 0; }
    .${NS}-group {
      padding: 8px 14px 4px; font-size: 11px; letter-spacing: .04em; color: var(--ayna-dim, rgba(255,255,255,.46));
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    .${NS}-task {
      padding: 9px 14px; border-top: 1px solid var(--ayna-line, #1d2330); cursor: pointer;
      display: flex; gap: 9px; align-items: flex-start;
    }
    .${NS}-task:hover { background: color-mix(in srgb, var(--ayna-text, #f4f2ef) 5%, transparent); }
    .${NS}-dot {
      width: 8px; height: 8px; border-radius: 50%; margin-top: 5px; flex: none; background: var(--ayna-accent, #de9446);
    }
    .${NS}-task[data-status=approved] .${NS}-dot { background: var(--ayna-good, #7bc47f); }
    .${NS}-task[data-status=in_progress] .${NS}-dot { background: var(--ayna-you, #e8b478); }
    .${NS}-task[data-status=proposed] .${NS}-dot { background: var(--ayna-agent, #c9a2e8); }
    .${NS}-task[data-status=rejected] .${NS}-dot { background: var(--ayna-bad, #e0685f); }
    .${NS}-task[data-status=approved] .${NS}-task-text { color: var(--ayna-dim, rgba(255,255,255,.46)); text-decoration: line-through; }
    .${NS}-task-text { flex: 1; min-width: 0; }
    .${NS}-task-meta { font-size: 11px; color: var(--ayna-dim, rgba(255,255,255,.46)); margin-top: 2px; }
    .${NS}-task-acts { display: flex; gap: 4px; flex: none; }
    .${NS}-task-acts button {
      border: 0; border-radius: 6px; padding: 2px 7px; font: 600 11px/1.6 inherit; cursor: pointer;
      background: color-mix(in srgb, var(--ayna-text, #f4f2ef) 10%, transparent); color: var(--ayna-text, #f4f2ef);
    }
    .${NS}-task-acts button:hover { background: var(--ayna-good, #7bc47f); color: var(--ayna-on-good, #0a0a0a); }
    .${NS}-task-acts button.${NS}-no:hover { background: var(--ayna-bad, #e0685f); }
    .${NS}-empty { padding: 18px 14px; color: var(--ayna-dim, rgba(255,255,255,.46)); }
    .${NS}-flash { animation: ${NS}-flash 1.1s ease-out 2; }
    @keyframes ${NS}-flash {
      0%, 100% { box-shadow: none; }
      40% { box-shadow: 0 0 0 3px var(--ayna-warn, #e0a458); }
    }
    .${NS}-card {
      position: fixed; z-index: 2147483646; width: 330px; max-width: calc(100vw - 16px); box-sizing: border-box;
      background: var(--ayna-panel, #121214); color: var(--ayna-panel-text, #f4f2ef);
      border-radius: 12px; padding: 14px;
      box-shadow: 0 6px 20px rgba(0,0,0,.55); border: 1px solid var(--ayna-panel-line, rgba(255,255,255,.10));
      font: 13px/1.55 -apple-system, system-ui, sans-serif;
      display: flex; flex-direction: column;
    }
    .${NS}-card .${NS}-badge {
      /* 11px is the floor for anything functional; "COMMENT 1" is a label the
         reader needs, not decoration. */
      display: inline-block; font-size: 11px; text-transform: uppercase;
      letter-spacing: .08em; font-weight: 700; padding: 3px 9px; border-radius: 999px;
      background: #fef3c7; color: #92400e; margin-bottom: 8px;
    }
    .${NS}-card[data-status=approved] .${NS}-badge, .${NS}-card[data-status=resolved] .${NS}-badge { background: #dcfce7; color: #166534; }
    .${NS}-card[data-status=rejected] .${NS}-badge { background: #fee2e2; color: #991b1b; }
    .${NS}-card[data-status=proposed] .${NS}-badge { background: #ede9fe; color: #5b21b6; }
    .${NS}-card textarea {
      width: 100%; min-height: 54px; resize: vertical; padding: 8px; margin-top: 8px; box-sizing: border-box;
      border: 1px solid var(--ayna-panel-line, rgba(255,255,255,.10)); border-radius: 8px; font: inherit;
      color: var(--ayna-panel-text, #f4f2ef); background: var(--ayna-panel, #121214);
    }
    .${NS}-fix {
      background: #f4f5f8; border-radius: 8px; padding: 8px 10px; margin: 8px 0;
      font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; color: #374151;
    }
    .${NS}-card p { margin: 0 0 10px; }
    /* The selector under a comment is a line of prose to the reader, whatever it
       is to the machine — it gets the same floor as the rest. */
    .${NS}-card .${NS}-when { color: var(--ayna-dim, rgba(255,255,255,.46)); font-size: 12px; margin-bottom: 10px; }
    .${NS}-pin i { font-style: normal; display: none; }
    .${NS}-pin:hover:not(:has(.${NS}-pin-edit:hover)) b { display: none; }
    .${NS}-pin:hover:not(:has(.${NS}-pin-edit:hover)) i { display: inline; }
    /* Its own target, because clicking the pin removes the comment. */
    .${NS}-pin-edit {
      position: absolute; left: 28px; top: 0; width: 24px; height: 24px; padding: 0;
      border: 0; border-radius: 999px; display: none; cursor: pointer;
      background: var(--ayna-surface, #17171a); color: var(--ayna-text, #f4f2ef);
      font: 600 13px/24px -apple-system, system-ui, sans-serif; text-align: center;
      box-shadow: 0 2px 8px rgba(0,0,0,.3);
    }
    /* The gap between the two is part of the pin, so the hover survives crossing it. */
    .${NS}-pin[data-id]::after { content: ''; position: absolute; left: 24px; top: 0; width: 4px; height: 24px; }
    .${NS}-pin[data-id]:hover .${NS}-pin-edit { display: block; }
    .${NS}-pin-edit:hover { background: var(--ayna-accent, #de9446); color: var(--ayna-on-accent, #0a0a0a); }
    /*
      Before and after, over the app's own area and nothing of ayna's.

      Above the verdict markers, which belong to the live page, and under the
      bar and the rail, so the round being compared stays readable beside it.
    */
    .${NS}-compare {
      position: fixed; z-index: 2147483645; overflow: hidden; touch-action: none; user-select: none; -webkit-user-select: none;
      left: var(--ayna-inset-left, 0px); right: 0; top: var(--ayna-inset-top, 0px); bottom: var(--ayna-inset-bottom, 0px);
      background: var(--ayna-surface, #0a0a0b); cursor: ew-resize; --at: 100%;
      font: 13px/1.4 -apple-system, system-ui, sans-serif;
    }
    .${NS}-compare canvas { position: absolute; left: 0; top: 0; display: block; pointer-events: none; }
    .${NS}-compare canvas + canvas { clip-path: inset(0 calc(100% - var(--at)) 0 0); }
    .${NS}-compare-edge {
      position: absolute; top: 0; bottom: 0; left: var(--at); width: 2px; margin-left: -1px;
      background: var(--ayna-accent, #de9446); box-shadow: 0 0 0 1px rgba(0,0,0,.25); outline: none;
    }
    /*
      The grip and the two names are one piece, up at the bar's edge.

      The grip used to be a disc halfway down the line, which on most pages is
      the headline: it covered the words being compared. The whole pane drags,
      so the grip only has to say so, and it can say it out of the way. Each
      name is as wide as the other, which keeps the grip on the line.
    */
    .${NS}-compare-grip {
      position: absolute; top: 10px; left: 50%; transform: translateX(-50%);
      display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; padding: 3px; border-radius: 999px;
      background: var(--ayna-bar, #0d0d0f); color: var(--ayna-text, #f4f2ef);
      border: 1px solid var(--ayna-line, rgba(255,255,255,.075)); box-shadow: 0 2px 10px rgba(0,0,0,.3);
      font: 600 12px/1 -apple-system, system-ui, sans-serif; white-space: nowrap;
    }
    .${NS}-compare-grip span { padding: 0 11px; text-align: center; }
    .${NS}-compare-grip i {
      display: grid; place-items: center; width: 30px; height: 24px; border-radius: 999px;
      background: var(--ayna-accent, #de9446); color: var(--ayna-on-accent, #0a0a0a);
    }
    .${NS}-compare-grip svg { width: 16px; height: 16px; }
    .${NS}-compare-edge:focus-visible .${NS}-compare-grip { outline: 2px solid var(--ayna-accent, #de9446); outline-offset: 2px; }
    .${NS}-compare-mark {
      position: absolute; pointer-events: none; box-sizing: border-box; border-radius: 6px;
      border: 2px solid var(--ayna-accent, #de9446); box-shadow: 0 0 0 1px rgba(0,0,0,.25), inset 0 0 0 1px rgba(0,0,0,.25);
    }
    .${NS}-compare:not([data-marks]) .${NS}-compare-mark { display: none; }
    .${NS}-compare .${NS}-preview-bar { position: absolute; cursor: default; width: max-content; max-width: calc(100% - 24px); box-sizing: border-box; }
    .${NS}-compare .${NS}-preview-bar span { white-space: normal; line-height: 1.35; }
    .${NS}-compare .${NS}-preview-bar button { flex: none; min-height: var(--ayna-icon-tap, 28px); }
    .${NS}-compare .${NS}-preview-bar button[aria-pressed=true] { background: var(--ayna-accent, #de9446); color: var(--ayna-on-accent, #0a0a0a); }
    .${NS}-compare-said { padding: 12px 16px; max-width: min(440px, calc(100vw - 24px)); box-sizing: border-box; line-height: 1.4; width: max-content; }
    /*
      Registered so it computes to pixels. Its value is the rail's clamp() of
      the window, and unregistered, getComputedStyle handed that back as text —
      so a crop could not tell where the app's area begins.
    */
    @property --ayna-inset-left { syntax: '<length>'; inherits: true; initial-value: 0px; }
    /*
      A finger, not a cursor: 44px targets, the size ayna itself flags anything
      under on everyone else's page. Set as tokens the base rules read, not as
      rules of their own: written as overrides they tied with the base rules on
      specificity and lost on source order, and a phone kept the 32px buttons.
    */
    @media (pointer: coarse) {
      :root {
        --ayna-bar-min: 60px; --ayna-tap: 44px; --ayna-icon-tap: 44px;
        --ayna-mode-tap: 44px; --ayna-mode-min: 44px; --ayna-row-tap: 44px;
      }
    }
  `;
  document.documentElement.appendChild(css);

  hl = document.createElement('div');
  hl.className = NS + '-hl';
  hl.setAttribute('data-ayna', '1');
  hl.style.display = 'none';
  document.documentElement.appendChild(hl);

  tag = document.createElement('div');
  tag.className = NS + '-tag';
  tag.setAttribute('data-ayna', '1');
  tag.style.display = 'none';
  document.documentElement.appendChild(tag);

  bar = document.createElement('div');
  bar.className = NS + '-bar';
  bar.setAttribute('data-ayna', '1');
  if (holdingFrame) bar.style.visibility = 'hidden';
  document.documentElement.appendChild(bar);
  // Listened for on the bar, which outlives the markup each phase rebuilds.
  bar.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-act=activity]')) setDrawer(!drawerOpen);
  });

  // Start out of the way on a sign-in screen: there is nothing to review until
  // the user is through it, and every click would otherwise become a comment.
  if (looksLikeSignIn() && state.mode === 'comment') {
    state.mode = 'browse';
    try {
      sessionStorage.setItem('ayna-mode', 'browse');
    } catch {
      // Not persistable here; the mode still applies to this page.
    }
    state.signIn = true;
  }
  setPhase('comment');
  watchForSignIn();

  /*
    A reload rebuilds this overlay from nothing, but the work lives in Node. Ask
    what was going on and go back to it — otherwise pressing F5 while changes were
    waiting for your verdict dropped you into a blank comment mode and the pending
    approvals looked lost.
  */
  if (window.__aynaState) {
    window.__aynaState()
      .then((st) => {
        if (!st) return;
        if (typeof st.count === 'number' && st.count > state.seq) {
          state.seq = st.count;
          refreshCount();
        }
        if (st.phase === 'reviewing') setPhase('review');
        else if (st.phase === 'awaiting-claude') setPhase('waiting');
      })
      .catch(() => {})
      .finally(() => frameIsReady('state'));
  } else if (window.__aynaCount) {
    window.__aynaCount().then((n) => {
      if (typeof n === 'number' && n > state.seq) {
        state.seq = n;
        refreshCount();
      }
    }).catch(() => {});
  }
  }

  /*
    Three phases, so the window never closes out from under the user:
      comment — click things, leave notes, send them
      waiting — Claude is editing; the page will reload itself when it's done
      review  — the changes are on screen; approve, or ask for more
  */
  /*
    The bar sheds by what fits, not by a guessed width.

    Its compact forms were tied to container widths measured with macOS's
    system font. Linux has no such font and falls back to a wider one, so at
    700px the review bar wrapped onto a second row, the page moved under
    markers already placed, and a verdict sat behind the bar. The container
    queries stay as the cheap first answer; this looks at the result and steps
    down a form at a time (see QUIET, COMPACT, PHONE) while the bar's items
    still sit on more than one row. It runs when the bar's contents change and
    once a resize settles — never per frame, where it would force a layout.
  */
  function fitBar() {
    if (!bar) return;
    const before = bar.dataset.crowded ?? '';
    delete bar.dataset.crowded;
    for (const level of ['1', '2', '3']) {
      if (!barWraps()) break;
      bar.dataset.crowded = level;
    }
    if ((bar.dataset.crowded ?? '') === before) return;
    reserveForBar();
    if (state.phase === 'review') repositionReview();
  }

  // Items on one row share a vertical centre; one that wrapped does not.
  function barWraps() {
    const mids = [...bar.children]
      .map((k) => k.getBoundingClientRect())
      .filter((r) => r.width && r.height)
      .map((r) => r.top + r.height / 2);
    return mids.some((m) => Math.abs(m - mids[0]) > 8);
  }

  function setPhase(phase) {
    if (!bar) return;
    // The space the bar needs is re-measured whenever it changes; see the
    // observer in reserveForBar, which is what actually catches it.
    requestAnimationFrame(() => {
      fitBar();
      reserveForBar();
    });
    const leavingReview = state.phase === 'review' && phase !== 'review';
    clearInterval(state.listenTimer);
    closeCompare();
    state.phase = phase;
    state.picking = phase === 'comment';
    if (leavingReview) clearReview();

    if (phase === 'comment') {
      /*
        All three modes visible at once.

        It used to be one button showing the *next* mode in a cycle, so the label
        said "Move mode" while you were in comment mode — you had to know the
        order to work out where you were, and reaching browse meant clicking
        through move. A segmented control says which one is on.
      */
      const MODES = [
        { id: 'comment', label: 'Comment', title: 'Click anything to comment on it' },
        /*
          Circling a thing is how people point at it. A rectangle is how a
          computer points at it — fine for a paragraph, hopeless for one node in a
          diagram surrounded by others. Drawing keeps the stroke, so the comment
          arrives with the shape the person actually drew.
        */
        { id: 'draw', label: 'Draw', title: 'Circle or scribble around what you mean' },
        { id: 'move', label: 'Move', title: 'Drag an element to try it somewhere else' },
        { id: 'browse', label: 'Browse', title: 'Use the app normally — nothing is captured' },
      ];
      const HINT = {
        comment: 'Click anything to comment',
        draw: 'Draw around what you mean — release to comment',
        move: 'Drag an element to reorder it',
        browse: state.signIn
          ? 'Sign in first — nothing is captured while you do'
          : 'Browsing — click links freely, nothing is captured',
      };
      const NEXT_LABEL = { comment: 'Move mode', move: 'Browse mode', browse: 'Comment mode' };
      // A glyph per mode, drawn in the label's ink, so the four read at a glance.
      const svg = (d) =>
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>';
      const ICON = {
        comment: svg('<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/>'),
        draw: svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>'),
        move: svg('<path d="M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20"/>'),
        browse: svg('<path d="M4 4l7 17 2.5-7.5L21 11Z"/>'),
      };

      /*
        Three groups, not one huddle in the middle.

        Everything used to be centred in a full-width strip: the hint, a mode
        toggle, a panel button, a count and the send button, all the same weight,
        with a third of the screen empty on either side. Nothing told you which of
        those changed what you were doing and which merely opened something, and
        the count appeared twice — once on the Tasks button and once beside it.

        Left says where you are, middle switches how you are working, right is the
        one action that ends the round.
      */
      bar.innerHTML =
        '<div class="' + NS + '-barside">' +
          brand() +
          '<span class="' + NS + '-hint">' + HINT[state.mode] + '</span>' +
        '</div>' +
        '<div class="' + NS + '-modes" role="group" aria-label="Mode">' +
          MODES.map((m) =>
            '<button data-act="setmode" data-mode="' + m.id + '"' +
            (state.mode === m.id ? ' aria-pressed="true" class="' + NS + '-on"' : ' aria-pressed="false"') +
            ' title="' + m.title + '" aria-label="' + m.label + '">' + ICON[m.id] +
            '<span class="' + NS + '-label">' + m.label + '</span></button>',
          ).join('') +
        '</div>' +
        '<div class="' + NS + '-barside ' + NS + '-baractions">' +
          '<button data-act="tasks" class="' + NS + '-ghost" title="Everything still owed on this page">' + TASKS_FACE + '</button>' +
          '<button data-act="send"' + (state.seq ? '' : ' disabled') +
            (state.seq ? '' : ' title="Comment on something first"') + '><span>Send<span class="' + NS + '-long"></span></span></button>' +
        '</div>';

      for (const b of bar.querySelectorAll('[data-act=setmode]')) {
        b.addEventListener('click', () => {
          state.mode = b.dataset.mode;
          try {
            sessionStorage.setItem('ayna-mode', state.mode);
          } catch {
            // Private mode or a blocked origin — the mode just won't persist.
          }
          clearSelection();
          hide();
          setPhase('comment');
        });
      }

      bar.querySelector('[data-act=tasks]').addEventListener('click', togglePanel);
      refreshTaskCount();
      const recipient = bar.querySelector('[data-act=send] .' + NS + '-long');
      const refreshRecipient = async () => {
        const listener = await window.__aynaListening?.().catch(() => null);
        const suffix = listener?.tool && listener.tool !== 'user' ? ' to ' + agentName(listener.tool) : '';
        if (recipient.textContent !== suffix) {
          recipient.textContent = suffix;
          fitBar();
        }
      };
      refreshRecipient();
      state.listenTimer = setInterval(refreshRecipient, 2000);
      bar.querySelector('[data-act=send]').addEventListener('click', () => {
        if (!state.seq) return;
        setPhase('waiting');
        window.__aynaDone();
      });
      return;
    }

    if (phase === 'waiting') {
      /*
        "Claude is making your changes" was a promise the page could not keep: it
        appeared the moment Send was pressed, whether or not anything was
        listening. When nothing was, the user sat watching a spinner that meant
        nothing. Say only what is true — sent — and speak up if it goes unanswered.
      */
      /*
        The same three places as the other phases, so nothing jumps to the
        middle and back. "Changes are in" is an outline: it is the way out when
        the window cannot see the edits land, not the thing to press next.
      */
      bar.innerHTML =
        '<div class="' + NS + '-barside">' +
          brand() +
          '<span class="' + NS + '-spin" aria-hidden="true"></span>' +
          '<span class="' + NS + '-waiting ' + NS + '-hint">Sent — waiting for pickup…</span>' +
        '</div>' +
        '<div class="' + NS + '-barside ' + NS + '-baractions">' +
          '<button data-act="applied" class="' + NS + '-ghost" title="Reload and show the result now">Changes are in</button>' +
        '</div>';

      /*
        A way out that does not need anything else to be running.

        This message used to be the end of the road: it cleared only when another
        process wrote a marker file, so a session that never ran `ayna applied`
        left the user watching a spinner over work that was already finished. The
        window watches for the edits now, and this button is for when it cannot
        see them — an edit in a container, on another machine, in a file the watch
        ignores.
      */
      bar.querySelector('[data-act=applied]').addEventListener('click', () => {
        if (window.__aynaApplied) window.__aynaApplied();
      });

      /*
        Say who is on the other end, and keep checking.

        The window used to wait 45 seconds and then say "not picked up yet",
        whether or not anything could ever pick it up. It asks instead (see
        listenerOf in annotate.mjs): nobody listening is said at once, with what
        to do about it; a round Claude has read says so; and the 45-second
        nudge is kept for a listener that has gone quiet.
      */
      const sentAt = Date.now();
      const check = async () => {
        const label = bar && bar.querySelector('.' + NS + '-waiting');
        if (!label || state.phase !== 'waiting') return;
        const listener = await window.__aynaListening?.().catch(() => null);
        if (!label.isConnected) return;
        const { status, tool, round } = listener ?? {};
        const late = Date.now() - sentAt > 45000;
        let text = 'Sent — waiting for pickup…';
        let activity = CARD_STATE.waiting;
        if (status === 'picked-up' || status === 'working') {
          activity = tool ? 'Working · ' + agentName(tool) : 'Work in progress';
          text = activity;
          if (status === 'picked-up') {
            text = tool ? agentName(tool) + (tool === 'user' ? ' have' : ' has') + ' picked this up — working on it…'
                        : 'Round picked up — work in progress…';
          }
        } else if (status === 'none') {
          text = 'Sent — no session is listening. Ask your agent to pick up this review.';
        } else if (late) {
          text = 'Not picked up yet — press “Changes are in” if they have landed';
        } else if (tool && tool !== 'user') {
          activity = 'Waiting for ' + agentName(tool);
          text = 'Sent — waiting for ' + agentName(tool) + ' to pick this up…';
        }
        label.textContent = text;
        label.classList.toggle(NS + '-warn', status === 'none' || (late && status !== 'picked-up' && status !== 'working'));
        const card = cards.at(-1);
        if (card?.state === 'waiting' && card.round === round) {
          card.el.querySelector('.' + NS + '-pill').textContent = activity;
          updateActivity();
        }
      };
      state.listenTimer = setInterval(check, 2000);
      check();
      return;
    }

    /*
      Review — three separate actions, none a side effect of another, and the same
      three-group layout as commenting so the bar does not rearrange itself under
      the user between phases.

      Close was the primary blue button, which made ending the review the most
      eye-catching thing on a screen whose entire purpose is judging what changed.
      The verdicts live out on the page, so nothing in this bar deserves primary
      until there is nothing left to judge — at which point Close is exactly what
      you want, and updateReviewBar promotes it.
    */
    bar.innerHTML =
      '<div class="' + NS + '-barside">' +
        brand() +
        '<span class="' + NS + '-hint">Changes are live — judge each one</span>' +
      '</div>' +
      '<div class="' + NS + '-progress ' + NS + '-count"></div>' +
      '<div class="' + NS + '-barside ' + NS + '-baractions">' +
        '<button data-act="tasks" class="' + NS + '-ghost">' + TASKS_FACE + '</button>' +
        /*
          Inline on a wide bar; behind ⋯ on a short one, where three more
          outlined buttons would wrap the bar onto a second and third row.
        */
        '<button data-act="overflow" class="' + NS + '-ghost" aria-label="More actions" aria-haspopup="true" ' +
        'aria-expanded="false">⋯</button>' +
        '<div class="' + NS + '-overflow">' +
          '<button data-act="compare" hidden class="' + NS + '-ghost" ' +
          'title="Slide between the page before this round and now">' + COMPARE_ICON + 'Compare</button>' +
          '<button data-act="more" class="' + NS + '-ghost" ' +
          'title="Go back to commenting without ending the review">Comment more</button>' +
          '<button data-act="approve-all" class="' + NS + '-ghost" ' +
          'title="Marks every pending change approved">Approve all</button>' +
          '<button data-act="close" class="' + NS + '-quiet" ' +
          'title="Ends the review — anything unjudged stays pending">Close</button>' +
        '</div>' +
      '</div>';

    // The comment pins gave way to the reload. A page that updated without one
    // still has them, sitting on the verdict each was replaced by.
    for (const pin of state.pins) pin.remove();
    state.pins.length = 0;

    // Re-anchor every comment on the changed page so each one can be judged
    // where it actually happened, not from memory.
    renderReview().then(updateReviewBar);

    bar.querySelector('[data-act=tasks]').addEventListener('click', togglePanel);
    refreshTaskCount();
    const overflow = bar.querySelector('.' + NS + '-overflow');
    bar.querySelector('[data-act=overflow]').addEventListener('click', () => setMenu(!overflow.classList.contains(NS + '-open')));
    // Choosing anything in it closes it; the item's own handler still runs.
    overflow.addEventListener('click', () => setMenu(false));
    bar.querySelector('[data-act=compare]').addEventListener('click', (ev) => toggleCompare(ev.currentTarget));
    bar.querySelector('[data-act=more]').addEventListener('click', () => {
      clearReview();
      state.seq = 0;
      setPhase('comment');
      window.__aynaMore();
    });
    bar.querySelector('[data-act=approve-all]').addEventListener('click', async () => {
      await window.__aynaApproveAll();
      await renderReview();
      updateReviewBar();
    });
    /*
      Closing takes a moment you can take back.

      One click used to end the review and take the window with it, with nothing
      in between — and the only undo was to start again and re-judge everything.
      A second and a half of "this is about to close, unless you say otherwise"
      costs nothing and makes an accidental ending recoverable.
    */
    bar.querySelector('[data-act=close]').addEventListener('click', () => {
      if (closing) return;
      closing = true;
      bar.innerHTML =
        '<div class="' + NS + '-barside">' +
          brand() +
          '<span class="' + NS + '-hint">Closing the review — anything unjudged stays waiting</span>' +
        '</div>' +
        '<div class="' + NS + '-barside ' + NS + '-baractions">' +
          '<button data-act="stay">Stay open</button>' +
        '</div>';

      // Node holds the countdown, so a reload in this moment cannot lose it.
      window.__aynaClosing?.(true);

      bar.querySelector('[data-act=stay]').addEventListener('click', () => {
        window.__aynaClosing?.(false);
        closing = false;
        setPhase('review');
      });
    });
  }

  function refreshCount() {
    if (!bar) return;
    const counter = bar.querySelector('.' + NS + '-count');
    if (counter) counter.textContent = countLabel();
    const send = bar.querySelector('[data-act=send]');
    if (send) send.disabled = state.seq === 0;
  }

  function makePin(n, r, { held = false } = {}) {
    const pin = document.createElement('div');
    pin.className = NS + '-pin';
    pin.setAttribute('data-ayna', '1');
    if (held) pin.style.visibility = 'hidden';
    pin.innerHTML =
      '<b></b><i>×</i>' +
      '<button type="button" class="' + NS + '-pin-edit" title="Edit this comment" aria-label="Edit this comment">✎</button>';
    pin.querySelector('b').textContent = String(n);
    pin.title = 'Click to remove this comment';
    pin.style.left = r.x + 'px';
    pin.style.top = r.y + 'px';
    document.documentElement.appendChild(pin);
    state.pins.push(pin);
    return pin;
  }

  /* A mistaken pin should be one click to undo, not a reason to restart. */
  function showPin(pin) {
    pin.style.visibility = '';
  }

  async function settlePin(pin, saving) {
    let res;
    try {
      res = await saving;
    } catch {
      pin.remove();
      state.pins = state.pins.filter((p) => p !== pin);
      state.seq = Math.max(0, state.seq - 1);
      refreshCount();
      return null;
    }
    if (res?.n) {
      pin.querySelector('b').textContent = res.n;
      state.seq = Math.max(state.seq, res.n);
    }
    showPin(pin);
    bindPinRemoval(pin, res && res.id);
    bindPinEdit(pin, res && res.id);
    return res;
  }

  function bindPinRemoval(pin, id) {
    if (!id) return;
    pin.dataset.id = String(id);
    pin.addEventListener('click', async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      await removeComment(id);
    });
  }

  async function removeComment(id) {
    const res = await window.__aynaRemove(id);
    if (!res || !res.ok) return false;
    const pin = state.pins.find((p) => p.dataset.id === String(id));
    pin?.remove();
    state.pins = state.pins.filter((p) => p !== pin);
    state.seq = res.count;
    refreshTaskCount();
    // Renumber what's left so the pins match the list Claude receives.
    state.pins.forEach((p, i) => {
      const label = p.querySelector('b');
      if (label) label.textContent = String(i + 1);
    });
    refreshCount();
    return true;
  }

  function bindPinEdit(pin, id) {
    const button = pin.querySelector('.' + NS + '-pin-edit');
    if (!id) {
      button.remove();
      return;
    }
    button.addEventListener('click', async (ev) => {
      // The pin removes on click; don't let this reach it.
      ev.preventDefault();
      ev.stopPropagation();
      const mine = (await window.__aynaList().catch(() => [])).find((c) => c.id === id);
      if (!mine) return;
      const r = pin.getBoundingClientRect();
      openEditor(mine, { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height });
    });
  }

  // Highlight a comment's element (or framed area), scrolled into view; returns its rect.
  function selectTarget(c) {
    const el = c.kind === 'region' ? null : findTarget(c);
    if (el && !isOurs(el)) {
      const v = el.getBoundingClientRect();
      if (v.bottom < barZone().bottom || v.top > viewportH()) el.scrollIntoView({ block: 'center', behavior: 'instant' });
      place(el);
      // The picking hints do nothing while editing.
      if (tag) {
        tag.innerHTML = '<b></b><i></i>';
        tag.querySelector('b').textContent = describe(el);
        tag.querySelector('i').textContent = 'editing comment ' + (c.n ?? '');
      }
      return rectOf(el);
    }
    const r = c.rect;
    if (!r) return null;
    if (r.y + r.height < scrollY || r.y > scrollY + viewportH()) {
      window.scrollTo({ top: Math.max(0, r.y - 120), behavior: 'instant' });
    }
    placeRect(r);
    if (tag) tag.style.display = 'none';
    return r;
  }

  function openEditor(c, rect) {
    closePopover();
    closePanel();
    state.picking = false;
    rect = selectTarget(c) ?? rect;
    pop = document.createElement('div');
    pop.className = NS + '-pop';
    pop.setAttribute('data-ayna', '1');
    pop.dataset.edit = String(c.id);
    pop.innerHTML =
      '<div class="' + NS + '-body">' +
      '<textarea></textarea>' +
      '<div class="' + NS + '-hint" data-role="edit-hint">Editing comment ' + (c.n ?? '') + ' · it has not been sent yet</div>' +
      '</div>' +
      '<div class="' + NS + '-row">' +
      '<span class="' + NS + '-esc">Esc to cancel</span>' +
      '<button class="' + NS + '-cancel">Cancel</button>' +
      '<button class="' + NS + '-save">Save</button>' +
      '</div>';
    const ta = pop.querySelector('textarea');
    ta.value = c.comment ?? '';
    document.documentElement.appendChild(pop);
    placeFloating(pop, rect ?? { x: scrollX + 24, y: scrollY + 24, width: 0, height: 0 });
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);

    pop.querySelector('.' + NS + '-cancel').addEventListener('click', () => closePopover());
    pop.querySelector('.' + NS + '-save').addEventListener('click', async () => {
      const res = await window.__aynaEdit(c.id, ta.value).catch(() => null);
      if (!res || !res.ok) {
        const hint = pop?.querySelector('[data-role=edit-hint]');
        if (hint) hint.textContent = 'Not saved: ' + ((res && res.reason) || 'the window did not answer');
        return;
      }
      closePopover();
    });
  }

  function countLabel() {
    return state.seq + (state.seq === 1 ? ' comment' : ' comments');
  }

  // Node flips the overlay into review mode after it has reloaded the page.
  window.__aynaReview = () => setPhase('review');

  /*
    A login can arrive after load — an SPA modal, a session expiring mid-review.
    Detecting it only once at startup left the user clicking a comment box onto a
    dialog they needed to fill in.
  */
  function watchForSignIn() {
    let queued = false;
    const check = () => {
      queued = false;
      if (state.phase !== 'comment' || state.mode !== 'comment') return;
      if (!looksLikeSignIn()) return;
      state.signIn = true;
      state.mode = 'browse';
      setPhase('comment');
    };
    new MutationObserver(() => {
      if (queued) return;
      queued = true;
      setTimeout(check, 150);
    }).observe(document.body || document.documentElement, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }

  const isOurs = (el) => !el || !el.closest || !!el.closest('[data-ayna]');

  const TEXT_INPUT = /^(text|email|password|search|tel|url|number|date|time|month|week|datetime-local)$/;

  /*
    Controls the user needs to actually operate — above all a login form. Clicking
    one used to open a comment box instead of focusing it, so the field stayed
    empty and there was no way to sign in without knowing to switch modes first.
  */
  function isFormField(el) {
    if (!el || !el.tagName) return false;
    const tag = el.tagName.toLowerCase();
    if (tag === 'textarea' || tag === 'select') return true;
    if (el.isContentEditable) return true;
    if (tag === 'input') return TEXT_INPUT.test((el.type || 'text').toLowerCase());
    return false;
  }

  /*
    A control that submits the form you are standing in. Once fields are typable,
    blocking the button that sends them is a dead end: you can fill a login and
    never get past it. Scoped to inside a <form> so an ordinary page button is
    still something you comment on by clicking.
  */
  function isFormAction(el) {
    if (!el || !el.tagName) return false;
    const tag = el.tagName.toLowerCase();
    const isButton =
      tag === 'button' || (tag === 'input' && /^(submit|button|image)$/.test((el.type || '').toLowerCase()));
    return isButton && !!el.closest('form');
  }

  /*
    A page you have to get past before there is anything to review.

    Deliberately narrow: a password field, or a URL that says so. An
    "email input + submit button" rule was tempting but matches the newsletter
    signup in the footer of half the landing pages you would want to review, and
    starting those in browse mode would be worse than the problem it solves.
    Email-only gates still work — form fields and submit controls are operable in
    comment mode regardless.
  */
  function looksLikeSignIn() {
    if (document.querySelector('input[type=password]')) return true;
    return /(^|\/)(sign-?in|log-?in|auth|sso|oauth)(\/|$)/i.test(location.pathname);
  }

  function rectOf(el) {
    const r = el.getBoundingClientRect();
    return {
      x: r.left + window.scrollX,
      y: r.top + window.scrollY,
      width: r.width,
      height: r.height,
    };
  }

  function place(el) {
    if (!hl) return;
    const r = rectOf(el);
    placeRect(r);
    showTag(el, r);
  }

  function placeRect(r) {
    if (!hl) return;
    hl.style.display = 'block';
    hl.style.left = r.x + 'px';
    hl.style.top = r.y + 'px';
    hl.style.width = r.width + 'px';
    hl.style.height = r.height + 'px';
  }

  // A comment's element, if its selector still matches; selectors may not survive a rewrite.
  function findTarget(c) {
    if (!c.selector) return null;
    try {
      return document.querySelector(c.selector);
    } catch {
      return null;
    }
  }

  function hide() {
    if (hl) hl.style.display = 'none';
    if (tag) tag.style.display = 'none';
  }

  /** Short devtools-style descriptor, so you can see what you're about to pick. */
  function describe(el) {
    let s = el.tagName.toLowerCase();
    if (el.id) return s + '#' + el.id;
    const cls = [...el.classList].filter((c) => c.indexOf(NS) !== 0)[0];
    return cls ? s + '.' + cls : s;
  }

  /*
    Like describe(), but for prose aimed at Claude. Sibling elements usually share
    a class ("div.plan before div.plan" tells nobody anything), so lead with the
    element's own text — that is what actually identifies it in the source.
  */
  function label(el) {
    const base = describe(el);
    const text = (el.innerText || '').trim().split('\n')[0].slice(0, 28);
    return text ? base + ' "' + text + '"' : base;
  }

  function showTag(el, r) {
    if (!tag) return;
    const canClimb = el.parentElement && el.parentElement !== document.documentElement;
    const operable = isFormField(el) || isFormAction(el);
    // A canvas is one element however much is drawn in it — the shapes inside are
    // pixels, not nodes, so traversal has nothing finer to offer. Framing a region
    // is the only way to point at part of it, and the crop carries the meaning.
    const isCanvas = el.tagName.toLowerCase() === 'canvas';
    tag.innerHTML =
      '<b></b>' +
      (isCanvas
        ? '<i>drag a box — a canvas is one element</i>'
        : operable
          ? '<i>⌥click to comment on it</i>'
          : canClimb || state.climb
            /*
              "resize" was wrong and confusing: the arrow keys do not resize
              anything, they walk up and down the element tree to change what is
              selected. Someone reading it reasonably expects to be adjusting a
              box.
            */
            ? '<i>↑↓ select wider · ⇧click to add</i>'
            : '');
    tag.querySelector('b').textContent = describe(el);
    tag.style.display = 'block';
    // Sit above the box unless we're at the top of the page.
    const above = r.y > 24;
    tag.style.left = r.x + 'px';
    tag.style.top = (above ? r.y - 22 : r.y + r.height + 4) + 'px';
  }

  /** The element the mouse is on, walked up `climb` levels. */
  function resolveTarget() {
    let el = state.hoverBase;
    for (let i = 0; i < state.climb && el && el.parentElement; i++) {
      if (el.parentElement === document.body || el.parentElement === document.documentElement) break;
      el = el.parentElement;
    }
    return el;
  }

  function markPicked(el) {
    const r = rectOf(el);
    const box = document.createElement('div');
    box.className = NS + '-picked';
    box.setAttribute('data-ayna', '1');
    box.style.left = r.x + 'px';
    box.style.top = r.y + 'px';
    box.style.width = r.width + 'px';
    box.style.height = r.height + 'px';
    document.documentElement.appendChild(box);
    return box;
  }

  function clearSelection() {
    for (const s of state.selection) s.box.remove();
    state.selection = [];
  }

  // Precise enough to find the node again, readable enough to grep for.
  function selectorFor(el) {
    if (el.id) return '#' + CSS.escape(el.id);
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && parts.length < 6) {
      if (node.id) {
        parts.unshift('#' + CSS.escape(node.id));
        break;
      }
      let part = node.tagName.toLowerCase();
      const classes = [...node.classList].filter((c) => c.indexOf(NS) !== 0).slice(0, 2);
      if (classes.length) part += '.' + classes.map((c) => CSS.escape(c)).join('.');
      const parent = node.parentElement;
      if (parent) {
        const sibs = [...parent.children].filter((s) => s.tagName === node.tagName);
        if (sibs.length > 1) part += ':nth-of-type(' + (sibs.indexOf(node) + 1) + ')';
      }
      parts.unshift(part);
      if (node === document.body) break;
      node = node.parentElement;
    }
    return parts.join(' > ');
  }

  function styleDigest(el) {
    const s = getComputedStyle(el);
    const keys = [
      'display', 'position', 'width', 'height', 'margin', 'padding', 'font-family',
      'font-size', 'font-weight', 'line-height', 'color', 'background-color',
      'border', 'border-radius', 'box-shadow', 'flex-direction', 'gap',
      'grid-template-columns', 'text-align',
    ];
    const out = {};
    for (const k of keys) {
      const v = s.getPropertyValue(k);
      if (v && v !== 'none' && v !== 'normal') out[k] = v;
    }
    return out;
  }

  document.addEventListener(
    'mousemove',
    (e) => {
      if (!state.picking || state.mode === 'browse') return;
      if (isOurs(e.target)) {
        hide();
        return;
      }
      // A new element under the cursor resets how far we had walked up.
      if (e.target !== state.hoverBase) {
        state.hoverBase = e.target;
        state.climb = 0;
      }
      place(resolveTarget());
    },
    true,
  );

  document.addEventListener(
    'click',
    (e) => {
      if (!state.picking || isOurs(e.target)) return;
      if (state.suppressClick) {
        state.suppressClick = false;
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      /*
        Browse mode lets the page work as a page. Without it every link is dead
        while the overlay is up, so a multi-page review is impossible — you could
        only ever comment on the first screen.

        Deliberately not ⌘/ctrl/middle-click: those open a new tab in every
        browser, and the overlay is bound to this page, so you would land
        somewhere ayna isn't watching.
      */
      if (state.mode === 'browse') return;

      // Filling and submitting a form must always be possible.
      // Alt-click to comment on the control itself instead.
      if ((isFormField(e.target) || isFormAction(e.target)) && !e.altKey) return;

      e.preventDefault();
      e.stopPropagation();
      // In move mode the drag handlers own the mouse.
      if (state.mode === 'move') return;
      const el = resolveTarget() || e.target;

      // Shift-click accumulates. A plain click finishes the set — and includes the
      // element you just clicked, which is what "click the third card" should mean.
      const held = state.selection.some((s) => s.el === el);
      if (!held) state.selection.push({ el, box: markPicked(el) });
      if (e.shiftKey) return;

      openPopover(el);
    },
    true,
  );

  document.addEventListener(
    'keydown',
    (e) => {
      /*
        Cycling variants is a thing you do repeatedly while looking at the page,
        and reaching for a button between each one puts the mouse where your eyes
        should be.
      */
      if (preview && !isOurs(e.target)) {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          preview.ui.querySelector(e.key === 'ArrowRight' ? '[data-act=next]' : '[data-act=prev]').click();
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          preview.ui.querySelector('[data-act=keep]').click();
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          preview.ui.querySelector('[data-act=drop]').click();
          return;
        }
      }
      if (e.key === 'Escape') {
        // The ⋯ menu and the drawer sit on top of everything else, so they go first.
        if (closeLayers()) {
          e.preventDefault();
          return;
        }
        // Let the page's own field handle Escape if that is where focus is.
        if (isFormField(document.activeElement) && !pop) return;
        closePopover();
        closeCard();
        clearSelection();
        return;
      }
      if (!state.picking || !state.hoverBase) return;
      // ArrowUp/Down drive DOM traversal — but not while someone is filling a field.
      if (isFormField(document.activeElement)) return;

      // Walk up/down the tree without moving the mouse.
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        const before = resolveTarget();
        state.climb += 1;
        if (resolveTarget() === before) state.climb -= 1; // already at the top
        place(resolveTarget());
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        state.climb = Math.max(0, state.climb - 1);
        place(resolveTarget());
      }
    },
    true,
  );

  /*
    Marquee selection.

    "Comment on this bit" is often about an area, not a single node — a cramped
    header block, a row of cards, the gap between two sections. Dragging a box
    captures that region as its own crop, plus every element substantially inside
    it so Claude still gets selectors and source locations to edit.
  */
  /*
    Freehand marking.

    The stroke is drawn on a full-page canvas above the app and below the
    chrome, then its bounding box becomes the region — so everything downstream
    (the crop, the task, the review marker) works exactly as it does for a
    dragged rectangle. The path itself is kept with the comment, because "this
    one, the one I circled" is information a bounding box throws away.
  */
  let inkCanvas = null;
  let inkPath = [];
  let inking = false;

  function ensureInk() {
    if (inkCanvas) return inkCanvas;
    inkCanvas = document.createElement('canvas');
    inkCanvas.className = NS + '-ink';
    inkCanvas.setAttribute('data-ayna', '1');
    document.documentElement.appendChild(inkCanvas);
    return inkCanvas;
  }

  function sizeInk() {
    const c = ensureInk();
    const w = viewportW();
    const h = viewportH();
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    return c;
  }

  function drawInk() {
    const c = sizeInk();
    const g = c.getContext('2d');
    g.clearRect(0, 0, c.width, c.height);
    if (inkPath.length < 2) return;
    g.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--ayna-warn').trim() || 'var(--ayna-warn, #e0a458)';
    g.lineWidth = 3;
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(inkPath[0].x - scrollX, inkPath[0].y - scrollY);
    for (const p of inkPath.slice(1)) g.lineTo(p.x - scrollX, p.y - scrollY);
    g.stroke();
  }

  function clearInk() {
    inkPath = [];
    inking = false;
    if (inkCanvas) {
      const g = inkCanvas.getContext('2d');
      g.clearRect(0, 0, inkCanvas.width, inkCanvas.height);
    }
  }

  document.addEventListener(
    'mousedown',
    (e) => {
      if (state.mode !== 'draw' || state.phase !== 'comment' || isOurs(e.target)) return;
      e.preventDefault();
      inking = true;
      inkPath = [{ x: e.pageX, y: e.pageY }];
      sizeInk();
    },
    true,
  );

  document.addEventListener(
    'mousemove',
    (e) => {
      if (!inking) return;
      inkPath.push({ x: e.pageX, y: e.pageY });
      drawInk();
    },
    true,
  );

  document.addEventListener(
    'mouseup',
    async (e) => {
      if (!inking) return;
      inking = false;
      if (inkPath.length < 4) {
        clearInk();
        return;
      }
      e.preventDefault();
      e.stopPropagation();

      const xs = inkPath.map((p) => p.x);
      const ys = inkPath.map((p) => p.y);
      const pad = 6;
      const rect = {
        x: Math.min(...xs) - pad,
        y: Math.min(...ys) - pad,
        width: Math.max(8, Math.max(...xs) - Math.min(...xs) + pad * 2),
        height: Math.max(8, Math.max(...ys) - Math.min(...ys) + pad * 2),
      };

      // A stroke that enclosed nothing is a slip of the hand, not a comment.
      if (rect.width < 12 && rect.height < 12) {
        clearInk();
        return;
      }

      state.suppressClick = true;
      // Same path as a dragged region from here on, so the crop, the task and
      // the review marker all behave identically — the only difference is the
      // shape the person drew, which is kept alongside.
      const within = elementsWithin(rect);
      openPopover(within[0] || document.body, {
        rect,
        elements: within,
        drawn: inkPath.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })),
      });
    },
    true,
  );

  let marqueeBox = null;

  function ensureMarquee() {
    if (marqueeBox) return marqueeBox;
    marqueeBox = document.createElement('div');
    marqueeBox.className = NS + '-marquee';
    marqueeBox.setAttribute('data-ayna', '1');
    document.documentElement.appendChild(marqueeBox);
    return marqueeBox;
  }

  function marqueeRect(m) {
    return {
      x: Math.min(m.startX, m.curX),
      y: Math.min(m.startY, m.curY),
      width: Math.abs(m.curX - m.startX),
      height: Math.abs(m.curY - m.startY),
    };
  }

  /** Elements mostly inside the box — the ones the user plausibly meant. */
  function elementsWithin(r) {
    const hits = [];
    for (const el of document.querySelectorAll('body *')) {
      if (isOurs(el)) continue;
      const b = rectOf(el);
      if (!b.width || !b.height) continue;
      const overlapW = Math.min(r.x + r.width, b.x + b.width) - Math.max(r.x, b.x);
      const overlapH = Math.min(r.y + r.height, b.y + b.height) - Math.max(r.y, b.y);
      if (overlapW <= 0 || overlapH <= 0) continue;
      if ((overlapW * overlapH) / (b.width * b.height) < 0.75) continue;
      hits.push(el);
    }
    // Drop elements whose ancestor is already in the set — keep the outermost.
    const outermost = hits.filter((el) => !hits.some((o) => o !== el && o.contains(el)));
    return outermost.slice(0, 8);
  }

  document.addEventListener(
    'mousedown',
    (e) => {
      if (state.mode !== 'comment' || state.phase !== 'comment' || isOurs(e.target) || pop) return;
      // Fields and submit controls still need real mouse events.
      if (isFormField(e.target) || isFormAction(e.target)) return;

      /*
        Swallow the press. Without this the page gets it too: on a canvas app the
        diagram pans away underneath the box you are trying to drag, and a drawing
        tool starts a stroke. Comment mode should be inert for the page.
      */
      e.preventDefault();
      e.stopPropagation();

      state.marquee = {
        startX: e.pageX,
        startY: e.pageY,
        curX: e.pageX,
        curY: e.pageY,
        active: false,
      };
    },
    true,
  );

  document.addEventListener(
    'mousemove',
    (e) => {
      const m = state.marquee;
      if (!m) return;
      m.curX = e.pageX;
      m.curY = e.pageY;
      const r = marqueeRect(m);
      // A few pixels of jitter is a click, not a drag.
      if (!m.active && Math.max(r.width, r.height) < 8) return;
      m.active = true;
      hide();
      const box = ensureMarquee();
      box.style.display = 'block';
      box.style.left = r.x + 'px';
      box.style.top = r.y + 'px';
      box.style.width = r.width + 'px';
      box.style.height = r.height + 'px';
      /*
        Say how big it is while it is being drawn.

        The size only appeared afterwards, inside the comment box, by which point
        the choice had been made. Framing a region on a canvas is the one gesture
        where the pixels are the whole message, and it was the one gesture with no
        feedback until it was too late to adjust.
      */
      box.textContent = Math.round(r.width) + ' × ' + Math.round(r.height);
    },
    true,
  );

  document.addEventListener(
    'mouseup',
    (e) => {
      const m = state.marquee;
      state.marquee = null;
      if (!m || !m.active) return;
      if (marqueeBox) marqueeBox.style.display = 'none';

      const r = marqueeRect(m);
      if (r.width < 12 || r.height < 12) return;

      // The click event that follows this mouseup would reopen a single-element
      // popover over the top of the region one.
      state.suppressClick = true;
      e.preventDefault();
      e.stopPropagation();

      const within = elementsWithin(r);
      openPopover(within[0] || document.body, { rect: r, elements: within });
    },
    true,
  );

  /*
    Drag-to-reorder.

    Deliberately limited to reordering among siblings. Freeform "drop it anywhere"
    dragging produces absolute positioning that maps back to unmaintainable CSS —
    a reorder maps to an actual source change (move this block before that one),
    which is a thing Claude can apply cleanly.
  */
  let dropLine = null;

  function ensureDropLine() {
    if (dropLine) return dropLine;
    dropLine = document.createElement('div');
    dropLine.className = NS + '-drop';
    dropLine.setAttribute('data-ayna', '1');
    document.documentElement.appendChild(dropLine);
    return dropLine;
  }

  function siblingUnder(x, y, parent, exclude) {
    const under = document.elementFromPoint(x, y);
    if (!under || isOurs(under)) return null;
    let node = under;
    while (node && node.parentElement !== parent) node = node.parentElement;
    return node && node !== exclude ? node : null;
  }

  document.addEventListener(
    'mousedown',
    (e) => {
      if (state.mode !== 'move' || state.phase !== 'comment' || isOurs(e.target)) return;
      const el = resolveTarget() || e.target;
      const parent = el.parentElement;
      if (!parent || parent === document.body || parent.children.length < 2) return;

      e.preventDefault();
      state.drag = {
        el,
        parent,
        fromIndex: [...parent.children].indexOf(el),
        ref: null,
        placeBefore: true,
      };
      el.style.opacity = '0.4';
      hide();
    },
    true,
  );

  document.addEventListener(
    'mousemove',
    (e) => {
      const d = state.drag;
      if (!d) return;
      const sib = siblingUnder(e.clientX, e.clientY, d.parent, d.el);
      const line = ensureDropLine();
      if (!sib) {
        line.style.display = 'none';
        d.ref = null;
        return;
      }
      const r = sib.getBoundingClientRect();
      // Horizontal rows get a vertical caret, stacked blocks get a horizontal one.
      const horizontal = r.height > 0 && r.width / r.height < 3;
      d.placeBefore = horizontal
        ? e.clientX < r.left + r.width / 2
        : e.clientY < r.top + r.height / 2;
      d.ref = sib;

      line.style.display = 'block';
      if (horizontal) {
        line.style.left = (d.placeBefore ? r.left : r.right) + window.scrollX - 1.5 + 'px';
        line.style.top = r.top + window.scrollY + 'px';
        line.style.width = '3px';
        line.style.height = r.height + 'px';
      } else {
        line.style.left = r.left + window.scrollX + 'px';
        line.style.top = (d.placeBefore ? r.top : r.bottom) + window.scrollY - 1.5 + 'px';
        line.style.width = r.width + 'px';
        line.style.height = '3px';
      }
    },
    true,
  );

  document.addEventListener(
    'mouseup',
    async (e) => {
      const d = state.drag;
      if (!d) return;
      state.drag = null;
      d.el.style.opacity = '';
      if (dropLine) dropLine.style.display = 'none';
      if (!d.ref) return;

      const beforeDesc = label(d.ref);
      const movedDesc = label(d.el);
      const anchor = d.placeBefore ? d.ref : d.ref.nextSibling;

      // Apply it live so the user sees the new order straight away.
      d.parent.insertBefore(d.el, anchor);
      const toIndex = [...d.parent.children].indexOf(d.el);
      if (toIndex === d.fromIndex) return;

      const n = ++state.seq;
      // A reorder deserves a marker too, and the same one-click undo.
      const pin = makePin(n, rectOf(d.el), { held: true });
      refreshCount();

      await settlePin(pin, window.__aynaSubmit({
        kind: 'move',
        comment:
          'Reorder: move ' + movedDesc + ' ' + (d.placeBefore ? 'before ' : 'after ') + beforeDesc +
          ' (position ' + (d.fromIndex + 1) + ' → ' + (toIndex + 1) + ' among its siblings).',
        selector: selectorFor(d.el),
        tag: d.el.tagName.toLowerCase(),
        id: d.el.id || null,
        classes: [...d.el.classList].filter((c) => c.indexOf(NS) !== 0),
        text: (d.el.innerText || '').trim().slice(0, 400),
        outerHTML: d.el.outerHTML.slice(0, 1500),
        elements: [describeElement(d.el)],
        move: {
          parentSelector: selectorFor(d.parent),
          movedSelector: selectorFor(d.el),
          referenceSelector: selectorFor(d.ref),
          placeBefore: d.placeBefore,
          fromIndex: d.fromIndex,
          toIndex,
          siblingOrder: [...d.parent.children].map((c) => label(c)),
        },
        rect: rectOf(d.el),
        styles: styleDigest(d.el),
        images: [],
        viewport: { width: window.innerWidth, height: window.innerHeight },
        url: location.href,
      }));
      refreshTaskCount();
    },
    true,
  );

  let pop = null;

  /*
    Anchor a floating panel to an element without letting it fall off screen.

    Page coordinates plus position:absolute put the box wherever the element was,
    which on a centred full-viewport layout can be half outside the window — you
    end up reading a comment box that is clipped at the edge. Measure in viewport
    space, flip above the target when there is no room below, and clamp.
  */
  /** How much of the bottom the mode bar occupies right now, wrapping included. */
  /*
    Ask the window how tall it is, not the document.

    documentElement.clientHeight is the viewport only in standards mode. On a page
    with no doctype the browser is in quirks mode and it returns the height of the
    content instead — 4344 on an 800px window, in the case that found this. Every
    "is there room below?" test then passed trivially, so the comment box never
    flipped above its anchor and simply ran off the bottom of the screen, taking
    "Add comment" with it. The user could see the box and could not file the
    comment, and the dead panel swallowed the next click.

    innerHeight is the viewport in both modes.
  */
  function viewportH() {
    return Math.round(window.visualViewport?.height ?? window.innerHeight);
  }
  function viewportW() {
    return Math.round(window.visualViewport?.width ?? window.innerWidth);
  }

  /*
    Reserve the space the bar occupies instead of overlaying it.

    Two layouts need two answers. A page that flows normally moves down with
    padding on the root. An app pinned to the viewport — `position: fixed`,
    `height: 100vh`, every canvas editor — ignores that completely, because its
    root is positioned against the viewport and not against the document. A
    transform on the root element makes it the containing block for those fixed
    descendants, which is the only thing that actually moves them.

    The transform is the more invasive of the two, so it is used only where the
    cheap answer provably does not work.
  */
  let reserved = '';
  let correctedFor = '';
  /*
    `correct: false` does the cheap pass only.

    The corrective pass below sets a height, forces a synchronous reflow to read
    the result, and sets the height again. That is fine once. On a resize it ran
    on every animation frame, so going full screen played a whole transition's
    worth of the page being laid out at one height and immediately re-laid at
    another — which is the flicker: not a repaint, two layouts per frame.

    During a drag the arithmetic alone is close enough to follow the window. The
    measured correction happens once, when the window stops moving.
  */
  function reserveForBar({ correct = true } = {}) {
    if (!bar || holdingFrame) return;

    /*
      Re-measure whenever the bar changes shape, not when we think it might have.

      This was re-run on phase change from a microtask, which is before the
      browser has laid the new bar out — so it measured the height of the bar that
      had just been replaced. Review has more buttons than commenting and wraps to
      70px where the old one was 52, and the page stayed pushed down by 52: the
      app's own fixed header sat in the 18px difference, underneath ayna's bar,
      with its buttons unclickable. An observer cannot be early.
    */
    if (!bar.__aynaRO && typeof ResizeObserver === 'function') {
      bar.__aynaRO = new ResizeObserver(() => reserveForBar());
      bar.__aynaRO.observe(bar);
    }

    /*
      The window's size belongs in this key.

      It held only the bar's height and the rail's width, and neither of those
      changes when somebody resizes the window — so the early return fired, the
      page kept the width and height it was given for the old window, and going
      full screen left the app in its original box with black around two edges.
      The one event that most obviously needs a re-measure was the one this
      skipped.
    */
    /*
      The window's size is deliberately NOT in this key any more.

      It was, because the page's box was written in pixels and nothing else
      recomputed it when the window changed. The cost was that every frame of a
      resize invalidated the key and rewrote height, width and transform on
      <body> — and a transform on body makes it the containing block for every
      fixed descendant, so each write re-rasterized that whole layer. That is the
      flicker: not wrong values, just the app being re-laid out on every frame of
      a drag.

      MEASURED across a 24-step resize: the bar stayed 53px and the rail stayed
      216px for all of it. Nothing this function decides actually changed. The
      page's box is expressed in calc() below so the browser follows the window
      itself, which means a resize now does no work here at all.
    */
    const h = Math.round(bar.getBoundingClientRect().height);
    /*
      The rail is keyed by what it was told to be, not by what it measures. Its
      measured width now follows the window, and keying on that would bring back
      exactly the per-frame rewrite described above.
    */
    const railSetting = !consoleEl ? 'none' : consoleMin ? 'min' : railWidth || 'auto';
    const key = [h, railSetting].join(':');
    if (!h) return;
    if (key === reserved) {
      // Same geometry. Only the deferred correction can still be owed.
      if (correct && correctedFor !== reserved) applyOvershoot();
      return;
    }
    reserved = key;
    correctedFor = ''; // a new geometry has not been checked yet

    /*
      Move the page, not the root.

      Transforming documentElement moved the bar with it — the overlay is
      appended to documentElement precisely so the app cannot style it — and the
      app's nav ended up back underneath. Body is the boundary that separates the
      two: the app lives inside it, the review chrome does not.
    */
    const root = document.body;
    document.documentElement.style.setProperty('--ayna-bar-h', h + 'px');
    /*
      Publish the insets so a measurement can correct for them without anything
      being moved. The alternative — handing the space back to measure and taking
      it again — flickered the whole app on every click.
    */
    document.documentElement.style.setProperty('--ayna-inset-top', h + 'px');

    /*
      Padding on the root was the first attempt and it only moves content that
      flows. Anything `position: fixed` — a sticky header, a canvas app, a toolbar
      pinned to an edge — is positioned against the viewport and ignores it
      entirely, so the app's own top bar stayed exactly where the review bar now
      was. Measured on a page with fixed chrome at all four edges, the app's nav
      buttons were still unclickable.

      A transform on the root makes it the containing block for its fixed
      descendants, which is the only thing that moves them. So it is the rule,
      not the exception.
    */
    /*
      The console takes space at the bottom on the same principle: whatever ayna
      draws over the app, the app gets that much less room rather than being
      covered by it.
    */
    /*
      The console takes width now, not height. Minimised is narrower, not
      weightless: a strip resting on someone's app is still ayna covering
      something.
    */
    // An expression, not a measurement, so the page follows the rail as the
    // window resizes without this function running.
    const rail = !consoleEl ? '0px' : consoleMin ? SPINE : RAIL_W;

    // Driven by the variables, so moving the bar moves the page without this
    // function running again.
    root.style.setProperty('transform', 'translate(var(--ayna-inset-left, 0px), var(--ayna-inset-top, 0px))', 'important');
    /*
      Viewport units, not percentages.

      `calc(100% - h)` resolves against the root's height, which is `auto` on most
      pages — so body's padding box came out zero, and a `position: fixed;
      inset: 0` app sized against it collapsed to nothing. Its controls piled up
      at the top of the screen, underneath the very bar this is meant to keep
      clear of them. `100vh` is the window either way.
    */
    /*
      Real pixels, measured now — not 100vh.

      `100vh` and the window's own idea of its height disagree by a stable margin
      in some browsers and window states, and the page kept ending about twenty
      pixels below the console no matter what the arithmetic said. Measuring the
      viewport the same way everything else here measures it removes the argument.
    */
    // Through a variable the narrow-window rule zeroes, so going narrow moves the
    // page without this function running — see the 899px media query.
    document.documentElement.style.setProperty('--ayna-inset-left', `var(--ayna-rail-inset, ${rail})`);
    document.documentElement.style.setProperty('--ayna-inset-bottom', '0px');

    /*
      Let the browser do the arithmetic.

      This was `viewportH() - h` in pixels, rewritten from JS on every resize
      frame. `100dvh` is the dynamic viewport and MEASURED in a real headed
      window it matches innerHeight exactly (951 = 951, 1800 = 1800), so the
      browser can track the window with no help. The old note here warned off
      `100vh` — rightly, it is the *static* viewport and disagrees — but dvh is a
      different unit and it is the correct one.

      The overshoot correction rides as its own variable rather than overwriting
      the height, so a measured fix survives the next time the bar changes size.
    */
    const tall = 'max(120px, calc(100dvh - var(--ayna-inset-top, 0px) - var(--ayna-overshoot, 0px)))';
    const wide = 'max(200px, calc(100dvw - var(--ayna-inset-left, 0px)))';
    root.style.setProperty('height', tall, 'important');
    root.style.setProperty('min-height', tall, 'important');
    root.style.setProperty('width', wide, 'important');
    dropStandIn();

    /*
      Then check, because the arithmetic is not the whole story.

      A first child's top margin collapses out through body, so the box starts
      lower than the transform put it and ends that much lower too — the page
      still finished twenty-one pixels underneath the console with every number
      correct. Forcing a block formatting context would fix the collapse and
      would also overwrite whatever display the app chose for its own body, which
      is not a trade worth making for a margin. Measuring the result and taking
      the difference off costs one reflow and assumes nothing.
    */
    if (correct) applyOvershoot();
  }

  /*
    Take off what a collapsed margin added.

    Self-contained on purpose. This began as a closure inside reserveForBar and
    read `root` and `room` from it — but the deferred call arrives on the path
    where the geometry has not changed, which returns before those are declared,
    so every deferred correction threw a temporal-dead-zone ReferenceError inside
    a setTimeout where nothing reports it. The symptom was the page sitting 40px
    below the window after a resize, which is precisely the margin it exists to
    remove, and silence everywhere else.
  */
  function applyOvershoot() {
    if (!bar) return;
    correctedFor = reserved;
    /*
      Publish the difference, do not overwrite the height.

      This used to replace the computed height with a pixel value, which undid
      the calc() that keeps the page tracking the window — one measurement and
      the page stopped following the window again. As a variable the correction
      composes with the calc instead of replacing it.
    */
    const docEl = document.documentElement;
    const previous = parseFloat(getComputedStyle(docEl).getPropertyValue('--ayna-overshoot')) || 0;
    const over = Math.round(document.body.getBoundingClientRect().bottom - viewportH());
    const next = Math.max(0, previous + over);
    if (Math.abs(next - previous) >= 1) docEl.style.setProperty('--ayna-overshoot', next + 'px');
  }

  const RESERVE_KEY = 'ayna-reserve';
  function rememberFrame() {
    if (!bar || !reserved) return;
    try {
      const cs = getComputedStyle(document.documentElement);
      const box = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return r.width && r.height
          ? { x: r.left, y: r.top, w: r.width, h: r.height, bg: getComputedStyle(el).backgroundColor }
          : null;
      };
      const root = document.documentElement.style;
      const lines = consoleEl?.querySelector('.' + NS + '-console-lines');
      sessionStorage.setItem(
        RESERVE_KEY,
        JSON.stringify({
          top: cs.getPropertyValue('--ayna-inset-top').trim() || '0px',
          left: cs.getPropertyValue('--ayna-inset-left').trim() || '0px',
          over: cs.getPropertyValue('--ayna-overshoot').trim() || '0px',
          bar: box(bar),
          rail: box(consoleEl),
          css: document.querySelector('style[data-ayna-css]')?.textContent ?? '',
          vars: [...root].filter((n) => n.startsWith('--ayna')).map((n) => [n, root.getPropertyValue(n)]),
          html: (bar?.outerHTML ?? '') + (consoleEl?.outerHTML ?? ''),
          railScroll: lines ? lines.scrollTop : 0,
        }),
      );
    } catch {
    }
  }
  window.addEventListener('pagehide', rememberFrame);

  function dropStandIn() {
    document.getElementById('ayna-reserve')?.remove();
    document.getElementById('ayna-reserve-snap')?.remove();
  }

  function frameIsReady(part) {
    frameReady[part] = true;
    if (holdingFrame && frameReady.state && (frameReady.feed || !consoleEl)) releaseFrame();
  }
  function releaseFrame() {
    if (!holdingFrame) return;
    holdingFrame = false;
    if (bar) bar.style.visibility = '';
    if (consoleEl) consoleEl.style.visibility = '';
    reserved = '';
    reserveForBar();
    dropStandIn();
  }
  if (holdingFrame) setTimeout(releaseFrame, 1500);

  /** Put the page back exactly as it was; a review must leave no trace. */
  function releaseBarSpace() {
    dropStandIn();
    try {
      sessionStorage.removeItem(RESERVE_KEY);
    } catch {}
    const root = document.body;
    document.documentElement.style.removeProperty('--ayna-bar-h');
    document.documentElement.style.removeProperty('--ayna-inset-top');
    document.documentElement.style.removeProperty('--ayna-inset-bottom');
    document.documentElement.style.removeProperty('--ayna-inset-left');
    document.documentElement.style.removeProperty('--ayna-overshoot');
    root.style.removeProperty('padding-top');
    root.style.removeProperty('transform');
    root.style.removeProperty('height');
    root.style.removeProperty('min-height');
    reserved = '';
  }
  window.__aynaReleaseSpace = releaseBarSpace;
  /*
    Give the page its full height back for the length of a measurement.

    ayna reserves space at both edges, so a live audit was describing a page a
    couple of hundred pixels shorter than the one the user actually ships — a
    real collision could stop reproducing simply because ayna was open. The
    person cares about their app, not their app with a review panel attached.
  */
  window.__aynaReserveSpace = () => {
    reserved = '';
    reserveForBar();
  };

  /*
    The rect the bar owns, in viewport coordinates.

    It was a single number — how much of the *bottom* to keep clear — which
    stopped meaning anything the moment the bar moved to the top. Floating panels
    ask this to decide where they fit, and a stale answer put them under the bar.
  */
  function barZone() {
    if (!bar) return { top: 0, bottom: 0, height: 0 };
    const b = bar.getBoundingClientRect();
    if (!b.height) return { top: 0, bottom: 0, height: 0 };
    return { top: 0, bottom: Math.round(b.bottom) + 12, height: Math.round(b.height) };
  }

  function placeFloating(el, r) {
    // Remember the anchor so a resize can put it back in the right place.
    el.__aynaAnchor = r;

    const vw = viewportW();
    const vh = viewportH();

    /*
      Bound the panel to what the window can actually show, then measure it. A
      panel taller than the viewport used to run off the bottom and take its
      buttons with it — visible, unreachable. Its body scrolls instead.
    */
    el.style.maxHeight = Math.max(160, vh - barZone().bottom - 24) + 'px';

    const box = el.getBoundingClientRect();
    const w = box.width || 320;
    const h = box.height || 240;

    const x = r.x - window.scrollX;
    const y = r.y - window.scrollY;

    /*
      The bar is at the top now, so the floor is the window and the ceiling is the
      bar. When it was at the bottom those were the other way round, and a panel
      that merely swapped ends would have opened underneath it.
    */
    const zone = barZone();
    const ceiling = zone.bottom + 8;
    // The console owns the bottom now, so the floor is its top edge — not the
    // window's. Without this the comment box opened underneath it.
    const floor = vh - 8;

    let top = y + r.height + 10;
    if (top + h > floor) top = y - h - 10; // no room below — flip above
    if (top < ceiling) top = ceiling; // nor above — sit under the bar

    // Last resort: if it fits nowhere, keep the bottom on screen rather than the
    // top. The buttons are at the bottom, and a panel whose buttons you cannot
    // reach is the same as no panel.
    if (top + h > floor) top = Math.max(ceiling, floor - h);

    el.style.position = 'fixed';
    // The rail owns the left edge, so that is the wall — not the window's.
    const wall = consoleEl ? Math.round(consoleEl.getBoundingClientRect().right) + 8 : 8;
    el.style.left = Math.min(Math.max(x, wall), Math.max(wall, vw - w - 8)) + 'px';
    el.style.top = Math.max(barZone().bottom + 8, top) + 'px';

    /*
      Place it again when it grows.

      Position was computed once, from a measurement taken the instant the panel
      was created — before the region crop had come back from Node and been added
      to it. The image then landed, the panel got taller, and everything below the
      fold went with it: "Add comment" rendered at y=823 in an 800px window, so the
      only way to file the comment was off screen. Nothing recovered from it
      either, because the stale panel stayed open and swallowed the next click.

      Anything that changes the height — the crop arriving, a pasted screenshot,
      the textarea growing — has to move it back into view.
    */
    el.__aynaPlacedH = h;
    if (!el.__aynaRO && typeof ResizeObserver === 'function') {
      el.__aynaRO = new ResizeObserver(() => {
        if (!el.isConnected || !el.__aynaAnchor) return;
        // Only react to a real size change, or re-placing would retrigger this.
        if (Math.abs(el.getBoundingClientRect().height - (el.__aynaPlacedH ?? 0)) < 2) return;
        placeFloating(el, el.__aynaAnchor);
      });
      el.__aynaRO.observe(el);
    }
  }

  /*
    Everything the overlay draws is positioned from measurements taken once. Resize
    the window — or go full screen — and the page reflows while the markers, pins
    and panels stay where the old layout put them. Recompute on any change to the
    viewport.
  */
  let relayoutQueued = false;
  let reviewSettleTimer = 0;
  let settleTimer = 0;
  // True between pressing Close and the window actually going, so the bar is not
  // rebuilt out from under the one button that can call it off.
  let closing = false;

  function relayout() {
    if (relayoutQueued) return;
    relayoutQueued = true;
    requestAnimationFrame(() => {
      relayoutQueued = false;
      hide(); // the hover highlight is stale the moment anything moves
      // Follow the window cheaply; measure once it stops. See reserveForBar.
      // Nothing to do per frame now; the page follows the window in CSS. The
      // collapsed-margin correction is still re-measured once the drag stops.
      reserveForBar({ correct: false });
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        correctedFor = '';
        fitBar();
        reserveForBar({ correct: true });
      }, 120);
      if (pop && pop.__aynaAnchor) placeFloating(pop, pop.__aynaAnchor);
      if (card && card.__aynaAnchor) placeFloating(card, card.__aynaAnchor);
      if (panel) placePanel();
      // Review markers are anchored to live elements, so re-derive them —
      // cheaply now, and properly once the user stops dragging.
      if (state.phase === 'review') {
        repositionReview();
        clearTimeout(reviewSettleTimer);
        reviewSettleTimer = setTimeout(() => {
          if (state.phase === 'review') renderReview().then(updateReviewBar);
        }, 200);
      }
    });
  }

  window.addEventListener('resize', relayout, { passive: true });
  window.addEventListener('orientationchange', relayout, { passive: true });

  function closePopover() {
    clearInk();
    hide();
    if (pop) {
      pop.remove();
      pop = null;
    }
    state.picking = true;
    state.target = null;
  }

  /** Everything Node needs to find this element again and edit its source. */
  function describeElement(el) {
    return {
      selector: selectorFor(el),
      tag: el.tagName.toLowerCase(),
      id: el.id || null,
      classes: [...el.classList].filter((c) => c.indexOf(NS) !== 0),
      text: (el.innerText || '').trim().slice(0, 400),
      outerHTML: el.outerHTML.slice(0, 1500),
      rect: rectOf(el),
      styles: styleDigest(el),
    };
  }

  function unionRect(rects) {
    const x = Math.min(...rects.map((r) => r.x));
    const y = Math.min(...rects.map((r) => r.y));
    const right = Math.max(...rects.map((r) => r.x + r.width));
    const bottom = Math.max(...rects.map((r) => r.y + r.height));
    return { x, y, width: right - x, height: bottom - y };
  }

  /*
    The directions worth naming.

    Borrowed from impeccable (Apache-2.0), whose live mode is built on the same
    observation: on an existing surface the job is nearly always variation
    WITHIN an identity rather than a new identity, and there are only so many
    axes that variation runs along. A short list you can point at beats a
    sentence you have to compose.
  */
  const ACTIONS = [
    { id: 'bolder', label: 'Bolder', hint: 'more presence — scale, weight or contrast' },
    { id: 'quieter', label: 'Quieter', hint: 'pull it back — less colour, ornament or weight' },
    { id: 'polish', label: 'Polish', hint: 'same design, better rhythm and detail' },
    { id: 'layout', label: 'Layout', hint: 'rearrange it — a different structure, not different spacing' },
    { id: 'typeset', label: 'Type', hint: 'pairing, scale and weight' },
    { id: 'colorize', label: 'Colour', hint: 'a different colour strategy, from the palette already here' },
  ];

  function openPopover(el, region) {
    closePopover();
    state.picking = false;
    state.target = el;
    if (!region) place(el);

    /*
      Three ways to aim a comment, in order of precedence:
        region        — a box the user dragged; the rect is exactly what they framed
        shift-click   — an explicit set of elements
        single click  — one element
    */
    const targets = region
      ? region.elements
      : state.selection.length
        ? state.selection.map((s) => s.el)
        : [el];
    const described = targets.map(describeElement);
    const r = region
      ? region.rect
      : unionRect(described.map((d) => d.rect));
    const images = [];

    pop = document.createElement('div');
    pop.className = NS + '-pop';
    pop.setAttribute('data-ayna', '1');
    /*
      What you are commenting on goes first, as a picture.

      The box opened with a monospace CSS path across the top — the most valuable
      line in the panel spent on a detail only Claude reads — and the crop of what
      you had framed appeared as a 48px square below the buttons with an AUTO
      badge over it, which read as a broken image rather than a preview. On a
      canvas that crop is the entire comment, so it is now the first thing in the
      box and big enough to recognise. The selector moved to the footer, where it
      belongs: useful, not important.

      The two hint lines became one. "The framed region is attached
      automatically" and "Paste, drop, or choose an image · Esc to cancel" were
      stacked, saying three different things at the same volume.
    */
    pop.innerHTML =
      '<div class="' + NS + '-body">' +
      '<div class="' + NS + '-preview"></div>' +
      '<textarea placeholder="' +
        (region ? 'What should change in this area?' : 'What should change about this?') +
      '"></textarea>' +
      '<div class="' + NS + '-thumbs"></div>' +
      '<div class="' + NS + '-hint">Paste or ' +
      '<label class="' + NS + '-attach">attach an image<input type="file" accept="image/*" multiple hidden></label>' +
      ' to show what you mean</div>' +
      /*
        Or ask for a direction instead of describing one.

        Writing "make this bolder" and waiting for an edit is the slow path, and
        the words are the lossy part: the intent is one of a small number of
        directions, and naming it is faster and less ambiguous than a sentence
        about it. The vocabulary is impeccable's, because it is a good one and
        because a design tool this sits next to already speaks it.

        These do not edit anything. Each asks for VARIANTS, which arrive through
        the preview bar that already exists — rendered in this window, source
        untouched until one is kept. That is the same promise the rest of the
        review makes, so an action is a question here, never a change.
      */
      '<div class="' + NS + '-acts">' +
        ACTIONS.map((a) =>
          '<button class="' + NS + '-act" data-action="' + a.id + '" title="' + a.hint + '">' + a.label + '</button>',
        ).join('') +
      '</div>' +
      '<div class="' + NS + '-sel"></div>' +
      '</div>' +
      '<div class="' + NS + '-row">' +
      '<span class="' + NS + '-esc">Esc to cancel</span>' +
      '<button class="' + NS + '-cancel">Cancel</button>' +
      '<button class="' + NS + '-save">Add comment</button>' +
      '</div>';

    const sel = described.length ? described[0].selector : 'region';
    pop.querySelector('.' + NS + '-sel').textContent = region
      ? 'region ' + Math.round(r.width) + '×' + Math.round(r.height) +
        (described.length ? ' · ' + described.map((d) => d.selector.split(' > ').pop()).join(', ') : '')
      : described.length > 1
        ? described.length + ' elements: ' + described.map((d) => d.selector.split(' > ').pop()).join(', ')
        : sel;

    document.documentElement.appendChild(pop);
    placeFloating(pop, r);

    const ta = pop.querySelector('textarea');
    ta.focus();

    /*
      Show what was framed. On a canvas this crop is the whole comment — there is
      no selector worth anything — so seeing it sit there as an attachment is the
      difference between trusting the tool and hoping.
    */
    if (region && window.__aynaPreview) {
      const preview = pop.querySelector('.' + NS + '-preview');
      // Say it is coming. A blank space that fills in silently is
      // indistinguishable from one that never will.
      preview.classList.add(NS + '-loading');
      preview.textContent = 'capturing the area…';
      window.__aynaPreview(r)
        .then((dataUrl) => {
          if (!pop) return;
          preview.classList.remove(NS + '-loading');
          if (!dataUrl) {
            preview.textContent = 'the area could not be captured — describe it instead';
            return;
          }
          preview.textContent = '';
          const img = document.createElement('img');
          img.src = dataUrl;
          img.alt = 'The area you framed, attached to this comment';
          preview.appendChild(img);
          const tag = document.createElement('span');
          tag.className = NS + '-cap';
          tag.textContent = 'attached · ' + Math.round(r.width) + '×' + Math.round(r.height);
          preview.appendChild(tag);
          // The box just grew; the observer in placeFloating moves it back into view.
        })
        .catch(() => {
          preview.classList.remove(NS + '-loading');
          preview.textContent = 'the area could not be captured — describe it instead';
        });
    }

    const thumbs = pop.querySelector('.' + NS + '-thumbs');

    // Paste, drop and file-picker all funnel through here. A reference image is
    // often the clearest way to say what you want, so make it hard to miss.
    function attach(file) {
      if (!file || file.type.indexOf('image/') !== 0) return;
      const reader = new FileReader();
      reader.onload = () => {
        images.push(reader.result);
        const img = document.createElement('img');
        img.src = reader.result;
        img.title = file.name || 'reference';
        thumbs.appendChild(img);
      };
      reader.readAsDataURL(file);
    }

    ta.addEventListener('paste', (ev) => {
      for (const item of (ev.clipboardData && ev.clipboardData.items) || []) {
        if (item.type.indexOf('image/') === 0) attach(item.getAsFile());
      }
    });

    pop.querySelector('.' + NS + '-attach input').addEventListener('change', (ev) => {
      for (const f of ev.target.files || []) attach(f);
    });

    for (const evt of ['dragenter', 'dragover']) {
      pop.addEventListener(evt, (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        pop.classList.add(NS + '-dragover');
      });
    }
    for (const evt of ['dragleave', 'drop']) {
      pop.addEventListener(evt, (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        pop.classList.remove(NS + '-dragover');
        if (evt === 'drop') {
          for (const f of (ev.dataTransfer && ev.dataTransfer.files) || []) attach(f);
        }
      });
    }

    /*
      An action asks for variants; it does not edit.

      The request goes out on the same event log everything else uses, so
      whichever agent is listening answers it — and it answers with
      `ayna preview`, which puts the variants in THIS window and leaves the
      source alone until one is kept. The note the user typed rides along when
      there is one: "bolder" plus "but keep it on one line" is a better brief
      than either half.
    */
    for (const button of pop.querySelectorAll('.' + NS + '-act')) {
      button.addEventListener('click', async () => {
        if (!window.__aynaDesignRequest) return;
        const note = pop.querySelector('textarea').value.trim();
        for (const b of pop.querySelectorAll('.' + NS + '-act')) b.setAttribute('data-busy', '1');

        await window
          .__aynaDesignRequest({
            action: button.dataset.action,
            note: note || null,
            selector: sel,
            url: location.href,
            rect: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) },
            html: (described[0]?.outerHTML ?? '').slice(0, 1200),
            styles: described[0]?.styles ?? null,
          })
          .catch(() => {});

        clearSelection();
        closePopover();
      });
    }

    pop.querySelector('.' + NS + '-cancel').addEventListener('click', () => {
      // Leaving the selection behind made every cancelled click accumulate, so
      // three separate attempts became one comment covering three elements.
      clearSelection();
      closePopover();
    });
    pop.querySelector('.' + NS + '-save').addEventListener('click', async () => {
      const text = ta.value.trim();
      if (!text && !images.length) {
        ta.focus();
        return;
      }

      const first = described[0] ?? { selector: 'body', tag: 'body', id: null, classes: [], text: '', outerHTML: '', styles: {} };
      const payload = {
        kind: region ? 'region' : 'comment',
        /*
          The stroke travels with the comment. A bounding box says where; the
          path says which one — "this node, the one I circled" is exactly the
          information a rectangle discards, and on a diagram it is the whole
          message.
        */
        region: region ? { rect: r, elementCount: described.length, drawn: region.drawn ?? null } : null,
        comment: text,
        // Primary target stays flat for simple single-element comments.
        selector: first.selector,
        tag: first.tag,
        id: first.id,
        classes: first.classes,
        text: first.text,
        outerHTML: first.outerHTML,
        // Every element this comment covers (one, unless shift-click was used).
        elements: described,
        rect: r,
        styles: first.styles,
        images,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        url: location.href,
      };

      clearSelection();
      closePopover();

      const n = ++state.seq;
      const pin = makePin(n, r, { held: true });
      refreshCount();

      await settlePin(pin, window.__aynaSubmit(payload));
      refreshTaskCount(); // the list gained one; say so without opening it
    });
  }

  /*
    Review overlay.

    After Claude's edits land, each comment is re-anchored on the *changed* page —
    by selector where the element still exists, by its recorded rect otherwise — so
    you can see exactly which portion was touched and judge it in place. Approving
    doesn't delete the comment: it stays as a green marker you can click to read,
    which is the record of what changed across the session.
  */
  const reviewNodes = [];
  let card = null;

  function clearReview() {
    for (const n of reviewNodes) n.remove();
    reviewNodes.length = 0;
    closeCard();
  }

  function closeCard() {
    if (card) {
      card.remove();
      card = null;
    }
  }

  function anchorFor(c) {
    const el = findTarget(c);
    return el ? rectOf(el) : c.rect;
  }

  /*
    Move the review markers; do not rebuild them.

    renderReview is async — it asks Node for the comment list over the exposed
    function bridge — and it tears down and recreates every marker node. Calling it
    from the resize handler meant an IPC round-trip and a full DOM rebuild on every
    animation frame, so dragging the window to full screen fired ~60 of them a
    second. That is the stutter, and it lands precisely when the user is resizing.

    Positions are all that can change during a resize. The comments have not moved,
    only their elements have, so re-derive rects from the nodes we already built.
  */
  /*
    Where a verdict bar goes without landing on somebody else's element.

    It always sat 28px above its own element, which on a stacked layout is inside
    the element above — the bar for the sub-heading was drawn across the bottom of
    the headline, over the very text that headline's own comment was about. When
    the space above belongs to something else that is also under review, the bar
    goes inside its own element instead, where it can only cover what it refers to.
  */
  function barTopFor(c, r, others) {
    const rects = others
      .filter((o) => o !== c)
      .map(anchorFor)
      .filter((q) => q && q.width);

    const free = (y) => {
      const band = { x: r.x, y, w: r.width, h: 26 };
      return !rects.some(
        (q) =>
          band.x < q.x + q.width &&
          band.x + band.w > q.x &&
          band.y < q.y + q.height &&
          band.y + band.h > q.y,
      );
    };

    /*
      Above is the natural place, below is the fallback, and only if both are
      taken does the bar go inside — covering the very text it is asking about is
      the worst of the three, so it has to be earned.

      The ceiling is the review bar, not the top of the window. Clamping to 0 put
      the verdict buttons for anything near the top of the page underneath ayna's
      own bar, where they could be seen and not clicked: the exact fault this tool
      reports in other people's UIs, committed in the one phase whose whole
      purpose is pressing those buttons.
    */
    const ceiling = barZone().bottom + 4;
    if (r.y - 28 >= ceiling && free(r.y - 28)) return r.y - 28;
    if (free(r.y + r.height + 4)) return r.y + r.height + 4;
    return Math.max(ceiling, r.y + 4);
  }

  function repositionReview() {
    const all = reviewNodes.map((n) => n.__aynaFor).filter(Boolean);
    for (const n of reviewNodes) {
      const c = n.__aynaFor;
      if (!c) continue;
      const r = anchorFor(c);
      if (!r || !r.width) continue;
      n.style.left = r.x + 'px';
      if (n.__aynaKind === 'bar') {
        n.style.top = barTopFor(c, r, all) + 'px';
      } else {
        n.style.top = r.y + 'px';
        n.style.width = r.width + 'px';
        n.style.height = r.height + 'px';
      }
    }
  }

  async function renderReview() {
    clearReview();
    if (!window.__aynaList) return;
    const comments = await window.__aynaList().catch(() => []);
    // Only anchor comments made on this page.
    const here = comments.filter((c) => !c.url || c.url.split('#')[0] === location.href.split('#')[0]);

    for (const c of here) {
      const r = anchorFor(c);
      if (!r || !r.width) continue;

      const box = document.createElement('div');
      box.className = NS + '-rev';
      box.setAttribute('data-ayna', '1');
      box.dataset.status = c.status;
      box.style.left = r.x + 'px';
      box.style.top = r.y + 'px';
      box.style.width = r.width + 'px';
      box.style.height = r.height + 'px';
      box.__aynaFor = c;
      box.__aynaKind = 'box';
      document.documentElement.appendChild(box);
      reviewNodes.push(box);

      /*
        The verdict lives on the element that changed. Making the user open a card
        first put a click between them and the decision, for every single comment.
      */
      const barEl = document.createElement('div');
      barEl.className = NS + '-revbar';
      barEl.setAttribute('data-ayna', '1');
      barEl.style.left = r.x + 'px';
      barEl.style.top = barTopFor(c, r, here) + 'px';

      const pin = document.createElement('div');
      pin.className = NS + '-revpin';
      pin.dataset.status = c.status;
      pin.title = c.comment + '  (click to read)';
      barEl.appendChild(pin);

      const ok = document.createElement('button');
      ok.className = NS + '-ok';
      ok.textContent = 'Looks right';
      const no = document.createElement('button');
      no.className = NS + '-no';
      no.textContent = 'Needs work';
      barEl.appendChild(ok);
      barEl.appendChild(no);

      barEl.__aynaFor = c;
      barEl.__aynaKind = 'bar';
      document.documentElement.appendChild(barEl);
      reviewNodes.push(barEl);

      const paint = () => {
        pin.dataset.status = c.status;
        box.dataset.status = c.status;
        pin.textContent =
          c.status === 'approved'
            ? '✓ ' + c.n
            : c.status === 'rejected'
              ? '↺ ' + c.n
              : c.status === 'in_progress'
                ? '⋯ ' + c.n // Claude has picked this one up
                : c.status === 'proposed'
                  ? '? ' + c.n // Claude's own suggestion, awaiting a word
                  : String(c.n);
        // Once judged, collapse to the badge — it stays as the record.
        ok.style.display = c.status === 'open' ? '' : 'none';
        no.style.display = c.status === 'open' ? '' : 'none';
      };
      paint();

      const set = async (status) => {
        const res = await window.__aynaResolve(c.id, status);
        if (!res || !res.ok) return;
        c.status = status;
        paint();
        closeCard();
        updateReviewBar();
      };

      ok.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        set('approved');
      });
      no.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        set('rejected');
      });
      pin.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        openCard(c, r, box, pin, paint);
      });
    }
  }

  function openCard(c, r, box, pin, paint) {
    closeCard();
    card = document.createElement('div');
    card.className = NS + '-card';
    card.setAttribute('data-ayna', '1');
    card.dataset.status = c.status;

    const done = c.status === 'approved';
    const proposal = c.status === 'proposed';

    /*
      A proposal is answered, not judged. Claude found this one itself, so the
      choices are go ahead, leave it, or say what to do instead — and that last
      one turns the suggestion into the user's own instruction rather than making
      them dismiss the card and write a comment from scratch.
    */
    card.innerHTML =
      '<div class="' + NS + '-body">' +
      '<div class="' + NS + '-badge"></div>' +
      '<p class="' + NS + '-text"></p>' +
      (proposal && c.fix ? '<div class="' + NS + '-fix"></div>' : '') +
      '<div class="' + NS + '-when"></div>' +
      (proposal ? '<textarea placeholder="…or tell me what to do instead"></textarea>' : '') +
      '</div>' +
      '<div class="' + NS + '-row">' +
      (proposal
        ? '<button class="' + NS + '-cancel" data-act="decline">Leave it</button>' +
          '<button class="' + NS + '-save" data-act="go">Go ahead</button>'
        : done
          ? '<button class="' + NS + '-cancel" data-act="reopen">Reopen</button>'
          /*
            Same colours as the inline bar. "Looks right" was the generic blue
            primary here and green out on the page, so one decision looked like
            two different ones depending on where you happened to click it.
          */
          : '<button class="' + NS + '-no" data-act="reject">Needs work</button>' +
            '<button class="' + NS + '-ok" data-act="resolve">Looks right</button>') +
      '</div>';
    if (proposal && c.fix) card.querySelector('.' + NS + '-fix').textContent = c.fix;

    card.querySelector('.' + NS + '-badge').textContent =
      c.status === 'approved'
        ? 'approved'
        : c.status === 'rejected'
          ? 'needs work'
          : c.status === 'in_progress' || c.worker
            ? (c.worker ? 'In progress · ' + agentName(c.worker) : 'In progress')
            : c.status === 'proposed'
              ? (c.source === 'user' ? 'You suggest' : author(c.source).who + ' suggests')
              : 'comment ' + c.n;
    card.querySelector('.' + NS + '-text').textContent = c.comment;
    card.querySelector('.' + NS + '-when').textContent =
      c.kind === 'move' ? 'a reorder you made' : c.kind === 'region' ? 'a region you framed' : c.selector || '';

    document.documentElement.appendChild(card);
    placeFloating(card, r);

    const set = async (status) => {
      const res = await window.__aynaResolve(c.id, status);
      if (!res || !res.ok) return;
      c.status = status;
      if (paint) paint();
      closeCard();
      updateReviewBar();
    };

    // Typing an instruction is itself the answer — sending it means "do that".
    const respond = async (verdict) => {
      const note = card.querySelector('textarea')?.value.trim();
      const res = await window.__aynaRespond(c.id, note ? 'redirect' : verdict, note || null);
      if (!res || !res.ok) return;
      c.status = res.status;
      if (paint) paint();
      closeCard();
      renderReview().then(updateReviewBar);
      refreshTaskCount();
    };
    card.querySelector('[data-act=go]')?.addEventListener('click', () => respond('approve'));
    card.querySelector('[data-act=decline]')?.addEventListener('click', () => respond('decline'));

    card.querySelector('[data-act=resolve]')?.addEventListener('click', () => set('approved'));
    card.querySelector('[data-act=reject]')?.addEventListener('click', () => set('rejected'));
    card.querySelector('[data-act=reopen]')?.addEventListener('click', () => set('open'));
  }

  async function updateReviewBar() {
    if (!bar || state.phase !== 'review' || !window.__aynaList) return;
    const [comments, now] = await Promise.all([
      window.__aynaList().catch(() => []),
      window.__aynaState?.().catch(() => null),
    ]);
    const compareButton = bar.querySelector('[data-act=compare]');
    if (compareButton) compareButton.hidden = !now?.compare;
    const resolved = comments.filter((c) => c.status === 'approved').length;
    const label = bar.querySelector('.' + NS + '-progress');
    const left = comments.length - resolved;
    if (label) {
      // Say what is left to do, not what has been done. "0 of 3 resolved" makes
      // the reader do the subtraction to find out whether they can leave.
      // The sentence carries the change of state, not the button.
      label.textContent = left
        ? left + ' left to judge'
        : 'All ' + comments.length + ' judged — nothing left to do';
      label.classList.toggle(NS + '-done', left === 0);
    }

    /*
      Say what the button does, and never dress it up as an acknowledgement.

      This relabelled itself "Done" and turned primary the moment everything was
      judged. "Done" reads as "I have finished looking" — a thing you say, not a
      thing that ends the session — so the natural response to judging the last
      comment was to press it, and the window vanished. The user's report was
      exactly that: everything done, and the UI closes immediately.

      Ending a review is always the same act and always says so. What changes when
      the work is finished is the sentence on the left, not the promise on the
      button.
    */
    const close = bar.querySelector('[data-act=close]');
    if (close && !closing) close.textContent = 'Close window';
    // The progress chip only fills in now, and its words can be what tips the bar over.
    fitBar();
  }

  /*
    Variants you can see before anything is written.

    Everywhere else here, a change reaches the source first and the verdict comes
    after — which makes "no, not that" expensive, because the edit has already
    happened and saying no does not undo it. A preview is a stylesheet in the
    page and nothing else: three versions of an element, switched between with
    one key, and the source is untouched until one is accepted.

    Deliberately CSS only. Anything that can restructure a page cannot be undone
    by removing a <style> tag, and a preview that cannot be cleanly withdrawn is
    just an edit with a nicer name.
  */
  let preview = null;

  function clearPreview() {
    document.getElementById(NS + '-preview-style')?.remove();
    preview?.ui?.remove();
    preview = null;
  }

  function paintVariant() {
    if (!preview) return;
    const v = preview.variants[preview.at];
    let style = document.getElementById(NS + '-preview-style');
    if (!style) {
      style = document.createElement('style');
      style.id = NS + '-preview-style';
      style.setAttribute('data-ayna', '1');
      document.documentElement.appendChild(style);
    }
    /*
      Win against an inline style, because that is what real pages have.

      A plain rule in an injected stylesheet loses to `style="font-size:20px"` on
      the element itself, so the first version of this cycled its labels
      convincingly and changed nothing on screen — the worst kind of preview,
      one that lies about what it is showing. Each declaration is marked
      important unless it already is, which beats inline and is still undone by
      removing the tag.
    */
    const important = v.css
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => (/!\s*important$/i.test(d) ? d : `${d} !important`))
      .join('; ');
    style.textContent = `${preview.selector} { ${important}; }`;

    const label = preview.ui.querySelector('[data-part=label]');
    label.textContent = `${v.label ?? 'variant'} · ${preview.at + 1}/${preview.variants.length}`;
    // The element is the point; keep it in view as the variants change it.
    document.querySelector(preview.selector)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  function startPreview(e) {
    if (!e.selector || !Array.isArray(e.variants) || !e.variants.length) return;
    clearPreview();

    const ui = document.createElement('div');
    ui.className = NS + '-preview-bar';
    ui.setAttribute('data-ayna', '1');
    ui.innerHTML =
      '<span data-part="label"></span>' +
      '<button data-act="prev" title="Previous variant">‹</button>' +
      '<button data-act="next" title="Next variant">›</button>' +
      '<button data-act="keep" class="' + NS + '-ok">Use this</button>' +
      '<button data-act="drop" class="' + NS + '-no">None of them</button>';
    document.documentElement.appendChild(ui);

    preview = { id: e.previewId ?? e.seq, selector: e.selector, variants: e.variants, at: 0, ui };

    const step = (by) => {
      preview.at = (preview.at + by + preview.variants.length) % preview.variants.length;
      paintVariant();
    };
    ui.querySelector('[data-act=prev]').addEventListener('click', () => step(-1));
    ui.querySelector('[data-act=next]').addEventListener('click', () => step(1));

    const answer = async (accepted) => {
      const v = preview.variants[preview.at];
      const { id, at } = preview;
      /*
        Take the preview down before telling anyone. What gets written to source
        is whatever Claude does with this answer, and leaving the stylesheet up
        would show the change twice over — once faked, once real.
      */
      clearPreview();
      await window.__aynaPreviewChoice?.(id, at, accepted, v.css, v.label ?? null);
    };
    ui.querySelector('[data-act=keep]').addEventListener('click', () => answer(true));
    ui.querySelector('[data-act=drop]').addEventListener('click', () => answer(false));

    paintVariant();
  }

  /*
    The console.

    One line per thing that happened, in the order it happened, with an input so
    an instruction can be given without leaving the page. It polls rather than
    being pushed to: the events live in a database written by another process,
    and a poll of an indexed integer column costs nothing next to inventing a
    channel to be notified over.
  */
  let consoleEl = null;
  let consoleSeq = 0;
  let consoleTimer = 0;
  let consoleMin = false;
  try {
    consoleMin = sessionStorage.getItem('ayna-console') === 'min';
  } catch {
    // Private mode; it just opens expanded each time.
  }
  // A width somebody dragged to, in px; '' means "follow the window".
  // localStorage, not session: a preferred width is a preference, not a state.
  let railWidth = '';
  try {
    const saved = Number(localStorage.getItem('ayna-rail-w'));
    if (saved >= 240) railWidth = Math.round(saved) + 'px';
  } catch {
    // Unreadable storage; the rail follows the window instead.
  }

  function setRailWidth(px) {
    railWidth = px ? Math.round(px) + 'px' : '';
    const rootStyle = document.documentElement.style;
    if (railWidth) rootStyle.setProperty('--ayna-rail-w', railWidth);
    else rootStyle.removeProperty('--ayna-rail-w');
  }

  /*
    Drag the right edge to set the width; double-click to hand it back to the
    window. Bounded so the rail can neither vanish nor take the page: 240px
    still fits a message box, and past 60% of the window the app under review
    is the thing being squeezed.
  */
  function wireGrip(grip) {
    const bound = (x) => Math.max(240, Math.min(x, Math.round(innerWidth * 0.6)));
    grip.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      grip.setPointerCapture(ev.pointerId);
      grip.classList.add(NS + '-dragging');
      const move = (m) => setRailWidth(bound(m.clientX));
      const up = () => {
        grip.removeEventListener('pointermove', move);
        grip.removeEventListener('pointerup', up);
        grip.removeEventListener('pointercancel', up);
        grip.classList.remove(NS + '-dragging');
        try {
          localStorage.setItem('ayna-rail-w', String(parseInt(railWidth, 10)));
        } catch {
          // It still holds for this window; it just will not be remembered.
        }
        reserveForBar();
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up);
      grip.addEventListener('pointercancel', up);
    });
    grip.addEventListener('dblclick', (ev) => {
      ev.stopPropagation();
      setRailWidth(0);
      try {
        localStorage.removeItem('ayna-rail-w');
      } catch {
        // Nothing was remembered, then.
      }
      reserveForBar();
    });
  }

  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  /*
    What each check is called, for a person.

    The rail printed the audit's own keys — "5 lowContrast · 22 smallTargets" —
    which are names for code. These are the short forms of what SEVERITY in
    audit.mjs says each one means, sized for a line in a narrow rail.
  */
  const FAULTS = {
    covered: ['covered control', 'covered controls'],
    offscreen: ['element off screen', 'elements off screen'],
    overlaps: ['overlap', 'overlaps'],
    clipped: ['text cut off', 'texts cut off'],
    lowContrast: ['low-contrast text', 'low-contrast texts'],
    noFocusIndicator: ['control with no focus ring', 'controls with no focus ring'],
    faintFocusIndicator: ['faint focus ring', 'faint focus rings'],
    unlabelled: ['unlabelled control', 'unlabelled controls'],
    smallTargets: ['small tap target', 'small tap targets'],
    tinyText: ['text under 12px', 'texts under 12px'],
  };
  const faultName = (key, n) => (FAULTS[key] ? FAULTS[key][n === 1 ? 0 : 1] : key);
  const faultList = (counts) =>
    Object.entries(counts ?? {})
      .filter(([, n]) => n > 0)
      .map(([k, n]) => `${n} ${faultName(k, n)}`)
      .join(' · ');
  const faultTotal = (counts) => Object.values(counts ?? {}).reduce((a, b) => a + (b || 0), 0);

  /*
    A message is somebody's words; everything else is a step, which says what
    happened in a title and keeps the particulars for the line under it — the
    split that lets the eye run down the titles and stop only where it matters.

    Rounds, notes, verdicts and checks are not here: they belong to a round and
    are drawn inside its card (see renderEvent).
  */
  const WORDING = {
    message: (e) => ({ text: e.text }),
    closed: (e) =>
      e.approved
        ? { glyph: '✓', tone: 'good', text: 'Review finished' }
        : { glyph: '■', text: 'Window closed', detail: 'pending work kept' },
    audit: (e) =>
      e.clean
        ? { glyph: '✓', tone: 'good', text: 'No layout faults' }
        : { glyph: '!', tone: 'warn', text: plural(faultTotal(e.counts), 'fault') + ' found', detail: faultList(e.counts) },
    claimed: (e) => ({ glyph: '↳', text: `Taken by ${agentName(e.tool ?? e.by)}`, detail: quote(noteOfTask.get(e.taskId)) }),
    'picked-up': (e) => ({ glyph: '↳', text: e.by ? agentName(e.by) + ' picked up the round' : 'Round picked up' }),
    ready: (e) => ({ glyph: '•', tone: 'live', text: `${e.pending} still waiting` }),
    preview: (e) => ({ glyph: '◐', text: `${plural(e.variants?.length ?? 0, 'variant')} to try`, detail: e.selector ?? '' }),
    'preview-accepted': (e) => ({
      glyph: '✓', tone: 'good', text: `Kept ${e.label ?? 'variant ' + ((e.variant ?? 0) + 1)}`, detail: 'write it in',
    }),
    'preview-rejected': () => ({ glyph: '×', text: 'None of them', detail: 'try something else' }),
  };

  /*
    Who did it, borrowed from the trace viewer in disler/super-simple-software-
    factory: lanes for each actor and blocks on a time axis, rather than a flat
    log where a machine measurement and a person's instruction look the same.

    Three lanes is the honest count here. The user, Claude, and ayna — which is
    neither of them and is the only one making claims that can be checked.
  */
  const LANE = { message: 'you', closed: 'you', audit: 'ayna', ready: 'ayna', claimed: 'ayna' };

  /*
    The time on the wall, not since the log began.

    Elapsed time was counted from the oldest event the panel had loaded, which
    was last week's as often as this window's, so "05:17" meant nothing anyone
    could check against a clock.
  */
  const clock = (at) => new Date(at ?? Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  /** A note, short enough to sit under a verdict without becoming the line. */
  const quote = (text) => {
    if (!text) return '';
    const t = String(text).replace(/\s+/g, ' ').trim();
    return '“' + (t.length > 64 ? t.slice(0, 63).trimEnd() + '…' : t) + '”';
  };

  /*
    The page a note was made on, as its path — the origin is the same for all
    of them. The root goes unsaid: it is where nearly every review starts, and
    "/" under every note was noise that hid the notes that were elsewhere.
  */
  const pageOf = (url) => {
    try {
      const u = new URL(url);
      const at = u.pathname + u.hash;
      return at === '/' ? '' : at;
    } catch {
      return '';
    }
  };

  function consoleLine(e) {
    const wording = WORDING[e.event];
    if (!wording) return null;
    const { text, detail, glyph, tone } = wording(e);
    if (!text) return null;

    const said = e.event === 'message';
    const speaker = said || e.event === 'picked-up' || e.event === 'preview' ? actor(said ? e.from : e.by) : null;
    const lane = speaker?.lane ?? LANE[e.event] ?? 'ayna';
    const row = document.createElement('div');
    row.className = NS + '-line';
    row.dataset.kind = said ? (e.from === 'user' ? 'you' : 'message') : e.event;
    row.dataset.lane = lane;

    const t = document.createElement('i');
    t.className = NS + '-at';
    t.textContent = clock(e.at);

    const b = document.createElement('b');
    if (said) {
      row.dataset.author = e.from ?? '';
      b.textContent = speaker.who;
    } else {
      row.dataset.step = '';
      if (tone) row.dataset.tone = tone;
      row.title = t.textContent + ' · ' + (speaker?.who ?? SPEAKER[lane]);
      b.textContent = glyph ?? '·';
    }

    const span = document.createElement('span');
    span.textContent = text;

    row.appendChild(t);
    row.appendChild(b);
    row.appendChild(span);
    if (detail) {
      const small = document.createElement('small');
      small.textContent = detail;
      row.appendChild(small);
    }
    return row;
  }

  /*
    A round is a card.

    The rail was one flat list. The round header was drawn when the round was
    sent, so the notes in it sat above their own heading; rows were named by
    task id; and nothing said whose move it was. A card holds a round from its
    first note to its verdict — what you asked, what Claude did, what ayna
    measured, what you decided — and its corner says who it is waiting on.

    Cards are rebuilt from the event stream whenever the overlay is, so they
    are never state of their own: the log is the record and this is a reading
    of it.
  */
  const CARD_STATE = {
    drafting: 'Not sent yet',
    waiting: 'Awaiting pickup',
    ready: 'Your turn',
    approved: 'Approved',
    sentback: 'Sent back',
    undone: 'Undone',
  };
  const cards = [];
  const cardOfTask = new Map();
  const noteOfTask = new Map();
  // This window's tab, once asked; undefined until then, null when it has none.
  let myTab;

  // Plain divs: this lives in the app's document, and an app is free to style
  // section and header — the demo pads every section by a screen's height.
  /*
    A round folds to its header.

    A long review is a column of finished rounds above the one that matters,
    and scrolling past them to reach it is the cost window-scoping was there to
    remove. So a round folds once it is settled and a newer one exists, to a
    line that still says how it went, and any round opens again on a click.
    One still waiting on you or on Claude never folds by itself.

    A fold made by hand is remembered for the tab, keyed by the event that
    began the round — the same on every rebuild, so a reload keeps it.
  */
  const SETTLED = new Set(['approved', 'sentback', 'undone']);
  const FOLDS = 'ayna-folds';
  const folds = (() => {
    try {
      return JSON.parse(sessionStorage.getItem(FOLDS) || '{}');
    } catch {
      return {};
    }
  })();

  function setFold(card, folded, byHand = false) {
    // A boolean, always: toggleAttribute(name, undefined) toggles instead of clearing.
    card.folded = Boolean(folded);
    card.el.toggleAttribute('data-folded', card.folded);
    card.head.setAttribute('aria-expanded', String(!card.folded));
    const notes = card.tasks.size;
    const files = card.files?.length ?? 0;
    card.el.querySelector('.' + NS + '-round-sum').textContent =
      [notes && plural(notes, 'note'), files && plural(files, 'file')].filter(Boolean).join(' · ');
    if (!byHand) return;
    folds[card.id] = folded;
    try {
      sessionStorage.setItem(FOLDS, JSON.stringify(folds));
    } catch {
      // Unremembered is fine; it folds again on the next rebuild.
    }
  }

  /** Fold what is finished, unless the user has said otherwise for that round. */
  function foldSettled() {
    for (const c of cards.slice(0, -1)) {
      if (!(c.id in folds) && SETTLED.has(c.state) && !c.folded) setFold(c, true);
    }
  }

  function newCard(lines, state, id) {
    const el = document.createElement('div');
    el.className = NS + '-round';
    el.innerHTML =
      '<div class="' + NS + '-round-head" role="button" tabindex="0" aria-expanded="true">' +
        '<span class="' + NS + '-chev" aria-hidden="true"></span><b></b><i class="' + NS + '-at"></i>' +
        '<span class="' + NS + '-round-sum"></span><span class="' + NS + '-pill"></span>' +
      '</div>' +
      '<div class="' + NS + '-round-body"></div>';
    lines.appendChild(el);
    const card = {
      el, head: el.querySelector('.' + NS + '-round-head'), body: el.querySelector('.' + NS + '-round-body'),
      tasks: new Map(), raised: new Set(), round: null, state: null, lastAt: '', id: String(id ?? cards.length),
    };
    const toggle = () => setFold(card, !card.folded, true);
    card.head.addEventListener('click', toggle);
    card.head.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      // The page underneath is in comment mode, where keys are shortcuts.
      ev.preventDefault();
      ev.stopPropagation();
      toggle();
    });
    cards.push(card);
    setCard(card, state);
    setFold(card, folds[card.id] ?? false);
    foldSettled();
    return card;
  }

  function setCard(card, state, { round, at } = {}) {
    card.state = state;
    card.el.dataset.state = state;
    if (round !== undefined) card.round = round;
    card.el.querySelector('b').textContent = card.round ? 'Round ' + card.round : 'Next round';
    if (at) card.el.querySelector('.' + NS + '-at').textContent = card.lastAt = clock(at);
    card.el.querySelector('.' + NS + '-pill').textContent = CARD_STATE[state];
    updateActivity();
    if (card.head) {
      setFold(card, card.folded);
      foldSettled();
    }
  }

  /** Once every note in a round is judged, the card says how it went. */
  function settleCard(card) {
    if (!card || !['ready', 'sentback', 'approved'].includes(card.state)) return;
    const verdicts = [...card.tasks.values()];
    if (verdicts.includes('rejected')) setCard(card, 'sentback');
    else if (verdicts.length && verdicts.every((v) => v === 'approved')) setCard(card, 'approved');
  }

  function item({ lane, who, text, detail, at, tone }) {
    const row = document.createElement('div');
    row.className = NS + '-item';
    row.dataset.lane = lane;
    if (tone) row.dataset.tone = tone;
    const b = document.createElement('b');
    b.textContent = who ?? SPEAKER[lane];
    const t = document.createElement('i');
    t.className = NS + '-at';
    t.textContent = at ? clock(at) : '';
    const span = document.createElement('span');
    span.textContent = text;
    row.append(b, t, span);
    if (detail) {
      const small = document.createElement('small');
      small.textContent = detail;
      row.appendChild(small);
    }
    return row;
  }

  /** The crop of what a note was about, so a card shows the thing and not only the words. */
  function attachCrop(row, taskId) {
    if (!taskId || !window.__aynaCrop) return;
    window.__aynaCrop(taskId).then((src) => {
      if (!src) return;
      const img = document.createElement('img');
      img.className = NS + '-crop';
      img.alt = '';
      img.src = src;
      row.appendChild(img);
    }).catch(() => {});
  }

  /*
    Into a card, saying the time only when it moves on. A round usually happens
    inside a few minutes, and "14:25" on every line was a column of the same
    four digits.
  */
  function addToCard(card, row) {
    const at = row.querySelector(':scope > .' + NS + '-at');
    if (at && at.textContent === card.lastAt) at.textContent = '';
    else if (at?.textContent) card.lastAt = at.textContent;
    card.body.appendChild(row);
    return row;
  }

  /*
    What the check after a round found, against the page before it.

    With a baseline the question is whether this round broke anything, and the
    faults it found waiting are context, not a verdict on the work. Without one
    — an older window, or the user browsed elsewhere meanwhile — it falls back
    to the totals and says only that they are on the page.
  */
  function gateWords(e) {
    if (e.unavailable) return { text: 'Could not check the page', detail: e.unavailable, tone: 'warn' };
    const total = faultTotal(e.counts);
    if (!e.before || !e.added) {
      return total
        ? { text: plural(total, 'fault') + ' on the page', detail: faultList(e.counts), tone: e.clean ? '' : 'warn' }
        : { text: 'No layout faults', tone: 'good' };
    }
    const added = faultTotal(e.added);
    const fixed = Object.entries(e.before).reduce((n, [k, was]) => n + Math.max(0, was - (e.counts?.[k] ?? 0)), 0);
    const already = total - added;
    const context = [already && `${already} already there`, fixed && `${fixed} fixed`].filter(Boolean).join(' · ');
    if (added) {
      return {
        text: plural(added, 'new fault') + ' since this round',
        detail: [faultList(e.added), context].filter(Boolean).join(' · '),
        tone: 'warn',
      };
    }
    if (!total) return { text: fixed ? 'No layout faults left' : 'No layout faults', detail: context, tone: 'good' };
    return { text: 'No new faults', detail: context, tone: 'good' };
  }

  /*
    The files a round changed, each one opening to its diff.

    Two path segments, not one: a Next app has a dozen page.tsx files, and the
    name alone says nothing about which. The diff is fetched when asked for,
    because most rounds are judged by looking at the page, not the source.
  */
  function fileList(key, files) {
    const list = document.createElement('div');
    list.className = NS + '-files';
    for (const f of files) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = NS + '-file';
      row.dataset.status = f.status;
      row.title = f.file;
      const name = document.createElement('span');
      name.textContent = f.file.split('/').slice(-2).join('/');
      const count = document.createElement('em');
      if (f.added) count.appendChild(document.createElement('ins')).textContent = '+' + f.added;
      if (f.removed) count.appendChild(document.createElement('del')).textContent = '−' + f.removed;
      if (!f.added && !f.removed && f.status !== 'modified') count.textContent = f.status;
      row.append(name, count);
      row.addEventListener('click', async () => {
        const open = row.nextElementSibling?.classList.contains(NS + '-diff');
        if (open) {
          row.nextElementSibling.remove();
          return;
        }
        const lines = await window.__aynaDiff?.(key, f.file).catch(() => null);
        const pre = document.createElement('div');
        pre.className = NS + '-diff';
        for (const l of lines ?? [{ t: '…', s: 'no diff to show' }]) {
          const line = document.createElement('div');
          line.dataset.t = l.t;
          line.textContent = (l.t === '…' ? '' : l.t + ' ') + (l.t === '…' ? l.s || '…' : l.s);
          pre.appendChild(line);
        }
        row.after(pre);
      });
      list.appendChild(row);
    }
    return list;
  }

  /*
    The page before a round, slid over the page after it.

    "Looks right?" was asked about a change whose old version was already gone,
    so the answer came from memory. Both photographs are of the same spot, so
    dragging the edge across is the change itself and nothing else.

    Drawn on canvases from bytes rather than as <img src="data:…">, which an
    app whose content policy leaves data: out of img-src would show as nothing.
  */
  function closeCompare() {
    compareSaid?.remove();
    compareSaid = null;
    if (!compare) return false;
    const { el, size, opener } = compare;
    compare = null;
    size.disconnect();
    el.remove();
    window.__aynaCompareDone?.();
    if (opener.isConnected) opener.focus({ preventScroll: true });
    return true;
  }

  function sayCompare(text) {
    compareSaid?.remove();
    const said = document.createElement('div');
    said.className = NS + '-preview-bar ' + NS + '-compare-said';
    said.setAttribute('data-ayna', '1');
    said.setAttribute('role', 'status');
    said.textContent = text;
    document.documentElement.appendChild(said);
    compareSaid = said;
    setTimeout(() => said.remove(), 6000);
  }

  /*
    One photograph on a canvas. `gap` opens `by` rows of blank at `y`, by
    repeating the row above, or takes that many out when it is negative.
  */
  function paintShot(canvas, image, { scale, shift }, gap = null) {
    const ctx = canvas.getContext('2d');
    canvas.width = image.width;
    canvas.height = image.height + (gap?.by ?? 0);
    // One image pixel to one screen pixel, or the text in both pictures goes soft.
    canvas.style.left = shift + 'px';
    canvas.style.width = canvas.width / scale + 'px';
    canvas.style.height = canvas.height / scale + 'px';
    if (!gap) {
      ctx.drawImage(image, 0, 0);
      return;
    }
    const { y, by } = gap;
    const rows = (from, to, n, height = n) => n > 0 && ctx.drawImage(image, 0, from, image.width, n, 0, to, image.width, height);
    rows(0, 0, y);
    if (by > 0) rows(Math.max(0, y - 1), y, 1, by);
    const rest = by > 0 ? y : y - by;
    rows(rest, y + Math.max(0, by), image.height - rest);
  }

  const readShot = (base64) =>
    createImageBitmap(new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: 'image/png' }));

  async function toggleCompare(opener, key = null) {
    const open = compare?.opener === opener;
    closeCompare();
    if (open || opener.disabled) return;
    opener.disabled = true;
    const phase = state.phase;
    try {
      const shots = await window.__aynaCompare(key).catch((err) => ({ ok: false, reason: err.message }));
      const images = shots?.ok ? await Promise.all([readShot(shots.after), readShot(shots.before)]) : null;
      // A round landing or going out while this was being taken has moved on from it.
      if (!images || state.phase !== phase) {
        window.__aynaCompareDone?.();
        if (shots && !shots.ok) sayCompare(shots.reason);
        return;
      }
      if (drawerOpen) setDrawer(false);
      closePanel();
      showCompare(shots, images, opener);
    } catch (err) {
      window.__aynaCompareDone?.();
      sayCompare('Could not compare: ' + err.message);
    } finally {
      opener.disabled = false;
    }
  }

  function compareWords({ regions, moved, most }) {
    const slid = moved ? 'moved ' + (moved > 0 ? 'down ' : 'up ') + Math.abs(moved) + 'px' : '';
    if (most) return 'Most of this view changed';
    if (!regions?.length) return slid ? 'Content ' + slid : 'Nothing changed in this part of the page';
    return plural(regions.length, 'area') + ' changed' + (slid ? ' · the rest ' + slid : '');
  }

  function showCompare(shots, [after, before], opener) {
    const el = document.createElement('div');
    el.className = NS + '-compare';
    el.setAttribute('data-ayna', '1');
    el.setAttribute('role', 'region');
    el.setAttribute('aria-label', 'Round ' + shots.round + ', before and after');
    const [under, over] = [document.createElement('canvas'), document.createElement('canvas')];
    el.append(under, over);

    const PAD = 4;
    const outlines = (shots.regions ?? []).map((r) => {
      const mark = document.createElement('div');
      mark.className = NS + '-compare-mark';
      mark.style.left = r.x + shots.shift - PAD + 'px';
      mark.style.width = r.width + PAD * 2 + 'px';
      mark.style.height = r.height + PAD * 2 + 'px';
      el.appendChild(mark);
      return { mark, y: r.y };
    });
    // What only moved, held level across the edge; or both pages exactly as they were.
    const { align } = shots;
    const lineUp = (on) => {
      const gapIn = (side) => (on && align?.side === side ? align : null);
      paintShot(under, after, shots, gapIn('after'));
      paintShot(over, before, shots, gapIn('before'));
      const opened = gapIn('after');
      for (const { mark, y } of outlines) {
        mark.style.top = y - PAD + (opened && y * shots.scale >= opened.y ? opened.by / shots.scale : 0) + 'px';
      }
    };
    lineUp(Boolean(align));
    const edge = document.createElement('div');
    edge.className = NS + '-compare-edge';
    edge.tabIndex = 0;
    edge.setAttribute('role', 'slider');
    edge.setAttribute('aria-label', 'How much of the page before to show');
    edge.setAttribute('aria-valuemin', '0');
    edge.setAttribute('aria-valuemax', '100');
    // The names travel with the edge, each on its own side of it.
    edge.innerHTML =
      '<div class="' + NS + '-compare-grip"><span>Before</span><i>' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" ' +
      'stroke-linejoin="round" aria-hidden="true"><path d="M8 7l-5 5 5 5M16 7l5 5-5 5"/></svg></i><span>After</span></div>';
    el.appendChild(edge);

    const foot = document.createElement('div');
    foot.className = NS + '-preview-bar';
    const words = document.createElement('span');
    words.textContent = compareWords(shots);
    foot.appendChild(words);
    const toggle = (act, text, title, set) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.act = act;
      b.textContent = text;
      b.title = title;
      b.setAttribute('aria-pressed', 'true');
      b.addEventListener('click', () => {
        const on = b.getAttribute('aria-pressed') !== 'true';
        b.setAttribute('aria-pressed', String(on));
        set(on);
      });
      foot.appendChild(b);
    };
    if (align) {
      toggle('compare-align', 'Line up', 'Hold what only moved level across the edge. Off shows both pages exactly as they were.', lineUp);
    }
    if (shots.regions?.length) {
      el.toggleAttribute('data-marks', true);
      toggle('compare-marks', 'Outlines', 'Outline what changed', (on) => el.toggleAttribute('data-marks', on));
    }
    const close = document.createElement('button');
    close.type = 'button';
    close.dataset.act = 'compare-close';
    close.textContent = 'Close';
    close.addEventListener('click', closeCompare);
    foot.appendChild(close);
    el.appendChild(foot);

    let at = 100;
    const move = (to) => {
      at = Math.min(100, Math.max(0, to));
      el.style.setProperty('--at', at + '%');
      edge.setAttribute('aria-valuenow', String(Math.round(at)));
    };

    let sweep = 0;
    const take = () => cancelAnimationFrame(sweep);
    const follow = (ev) => {
      const box = el.getBoundingClientRect();
      move(((ev.clientX - box.left) / box.width) * 100);
    };
    el.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || foot.contains(ev.target)) return;
      ev.preventDefault();
      take();
      edge.focus({ preventScroll: true });
      el.setPointerCapture(ev.pointerId);
      follow(ev);
    });
    el.addEventListener('pointermove', (ev) => {
      if (el.hasPointerCapture(ev.pointerId)) follow(ev);
    });
    // The page is standing where the photographs were taken; it must stay there.
    el.addEventListener('wheel', (ev) => ev.preventDefault(), { passive: false });
    edge.addEventListener('keydown', (ev) => {
      const step = ev.shiftKey ? 10 : 2;
      const to = { ArrowLeft: at - step, ArrowRight: at + step, Home: 0, End: 100 }[ev.key];
      if (to === undefined) return;
      // An app listening for arrows on the document would act on these too.
      ev.preventDefault();
      ev.stopPropagation();
      take();
      move(to);
    });

    document.documentElement.appendChild(el);
    const width = el.clientWidth;
    // The photographs are of one width; at another they are of some other page.
    const size = new ResizeObserver(() => {
      if (el.clientWidth !== width) closeCompare();
    });
    size.observe(el);
    compare = { el, size, opener };
    edge.focus({ preventScroll: true });

    // Open on the old page and wipe to the middle, which shows what the edge does.
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      move(50);
      return;
    }
    move(100);
    const began = performance.now();
    const frame = (t) => {
      const p = Math.min(1, Math.max(0, (t - began) / 700));
      move(100 - 50 * (1 - (1 - p) ** 3));
      if (p < 1) sweep = requestAnimationFrame(frame);
    };
    sweep = requestAnimationFrame(frame);
  }

  /*
    The way back from a round, on the round.

    Two steps, because it rewrites files: the first press says how many, the
    second does it. A refusal is said in the card — which file changed since,
    or why not now — rather than failing quietly, since the user pressed it
    expecting their files back.
  */
  function undoControl(key, files) {
    const acts = document.createElement('div');
    acts.className = NS + '-round-acts';
    const go = document.createElement('button');
    go.type = 'button';
    const keep = document.createElement('button');
    keep.type = 'button';
    keep.dataset.act = 'undo-keep';
    keep.textContent = 'Keep';
    const said = document.createElement('span');
    const idle = () => {
      go.dataset.act = 'undo';
      go.textContent = 'Undo this round';
      go.title = 'Put ' + plural(files.length, 'file') + ' back the way they were before this round';
      go.disabled = false;
      keep.remove();
    };
    idle();
    acts.append(go, said);

    keep.addEventListener('click', () => {
      said.textContent = '';
      idle();
    });
    go.addEventListener('click', async () => {
      if (go.dataset.act === 'undo') {
        go.dataset.act = 'undo-confirm';
        go.textContent = 'Undo ' + plural(files.length, 'file');
        said.textContent = '';
        go.after(keep);
        return;
      }
      go.disabled = true;
      const done = await window.__aynaUndo?.(key).catch((err) => ({ ok: false, reason: err.message }));
      if (done?.ok) {
        // The changes are gone, so there is nothing left on the page to judge.
        if (state.phase === 'review') {
          clearReview();
          state.seq = 0;
          setPhase('comment');
          window.__aynaMore();
        }
        pumpConsole();
        return;
      }
      const names = (list) => list.map((f) => f.split('/').pop()).join(', ');
      said.textContent = done?.conflicts?.length
        ? 'Not undone: ' + names(done.conflicts) + ' changed after this round'
        : done?.unknown?.length
          ? 'Not undone: no copy of ' + names(done.unknown) + ' from before'
          : 'Not undone: ' + (done?.reason ?? 'the window did not answer');
      idle();
    });
    return acts;
  }

  const draftRow = (card, taskId) =>
    card?.body.querySelector('[data-task="' + CSS.escape(String(taskId)) + '"]') ?? null;

  const roundCard = (round) => [...cards].reverse().find((c) => c.round === round) ?? cards.at(-1) ?? null;

  /** Draw one event. Returns false for anything the rail does not show. */
  function renderEvent(e, lines) {
    const last = cards.at(-1) ?? null;

    if (e.event === 'task' && 'url' in e) {
      // A note being raised: it belongs to the round that has not been sent yet.
      if (e.status === 'proposed') {
        noteOfTask.set(e.taskId, e.comment);
        const row = item({
          ...author(e.source), text: e.comment ?? '', at: e.at,
          detail: 'a suggestion · waiting for your word',
        });
        // Not the round's, so not in its card, where it would fold away unseen.
        lines.appendChild(row);
        return true;
      }
      /*
        Only a note made in this window is a draft of its next round. One filed
        from elsewhere — another window, the CLI, an import — is not going out
        with anything sent from here, and drawing it as "Not sent yet" said
        that it was.
      */
      noteOfTask.set(e.taskId, e.comment);
      if (myTab && e.tabId !== myTab) {
        // Signed by whoever wrote it. A note with no source is the user's own —
        // from another window, the CLI or an import — not the checker's.
        const row = item({ ...author(e.source ?? 'user'), text: e.comment ?? '', at: e.at, detail: 'filed outside this window · in Tasks' });
        lines.appendChild(row);
        return true;
      }
      const card = last && last.state === 'drafting' ? last : newCard(lines, 'drafting', e.seq);
      card.tasks.set(e.taskId, e.status ?? 'open');
      card.raised.add(e.taskId);
      cardOfTask.set(e.taskId, card);
      const row = addToCard(card, item({ ...author(e.source ?? 'user'), text: e.comment ?? '', detail: pageOf(e.url), at: e.at }));
      row.dataset.task = e.taskId;
      attachCrop(row, e.taskId);
      return true;
    }

    // Update the draft row in place rather than adding a second line.
    if (e.event === 'note-edited') {
      noteOfTask.set(e.taskId, e.comment);
      const text = draftRow(cardOfTask.get(e.taskId), e.taskId)?.querySelector(':scope > span');
      if (text) text.textContent = e.comment ?? '';
      return false;
    }

    if (e.event === 'task') {
      const card = cardOfTask.get(e.taskId) ?? last;
      // A draft that will no longer go out leaves the card, rather than reading "No longer needed".
      if (e.status === 'obsolete' && card?.state === 'drafting' && card.raised.has(e.taskId)) {
        draftRow(card, e.taskId)?.remove();
        card.tasks.delete(e.taskId);
        card.raised.delete(e.taskId);
        cardOfTask.delete(e.taskId);
        if (!card.tasks.size) {
          card.el.remove();
          cards.splice(cards.indexOf(card), 1);
        }
        return false;
      }
      const note = quote(noteOfTask.get(e.taskId));
      if (card?.tasks.has(e.taskId) || card === last) card?.tasks.set(e.taskId, e.status);
      const said = {
        approved: { lane: 'you', text: 'Approved', tone: 'good' },
        in_progress: { ...actor(e.by), text: 'Working on it' },
        applied: { ...actor(e.by), text: 'Done' },
        needs_confirmation: { lane: 'ayna', text: 'Needs your confirmation', tone: 'warn' },
        obsolete: { lane: 'ayna', text: 'No longer needed' },
      }[e.status];
      // "rejected" is drawn from its own event, which carries the note; "open"
      // again is bookkeeping for a retry, not something anyone did.
      if (!said) return false;
      const row = item({ ...said, detail: note, at: e.at });
      if (card) addToCard(card, row);
      else lines.appendChild(row);
      settleCard(card);
      return true;
    }

    if (e.event === 'round') {
      const card = last && last.state === 'drafting' ? last : newCard(lines, 'waiting', e.seq);
      setCard(card, 'waiting', { round: e.round, at: e.at });
      // Every note the round carries is the round's to settle, wherever it was
      // written — a retry, or work left open by another window.
      for (const n of e.notes ?? []) {
        card.tasks.set(n.taskId, 'open');
        cardOfTask.set(n.taskId, card);
        if (!noteOfTask.has(n.taskId)) noteOfTask.set(n.taskId, n.comment);
      }
      // Those carried in travel with this round but were not written in it.
      const others = e.notes
        ? e.notes.filter((n) => !card.raised.has(n.taskId)).length
        : (e.open ?? 0) - card.raised.size;
      if (others > 0) {
        const p = document.createElement('p');
        p.className = NS + '-round-note';
        p.textContent = 'Also sends ' + plural(others, 'earlier note');
        card.body.appendChild(p);
      }
      return true;
    }

    if (e.event === 'picked-up') {
      const card = roundCard(e.round);
      if (card?.state === 'waiting') {
        card.el.querySelector('.' + NS + '-pill').textContent = e.by ? 'Working · ' + agentName(e.by) : 'Work in progress';
        updateActivity();
      }
    }

    if (e.event === 'applied') {
      const card = roundCard(e.round);
      if (!card) return false;
      const how = { user: 'you said the changes are in', 'file-change': 'noticed from the edits' }[e.via] ?? '';
      const files = e.files ?? [];
      const row = addToCard(card, item({
        ...actor(e.by), at: e.at, detail: how,
        text: files.length ? 'Finished · ' + plural(files.length, 'file') : 'Finished',
      }));
      if (files.length) row.appendChild(fileList(e.key, files));
      card.files = files;
      card.key = e.key;
      card.compare = Boolean(e.compare);
      setCard(card, 'ready');
      return true;
    }

    if (e.event === 'gate') {
      const card = roundCard(e.round);
      if (!card) return false;
      addToCard(card, item({ lane: 'ayna', at: e.at, ...gateWords(e) }));
      // Offered once the round has finished landing — the check is the last
      // step of that — so an undo never races the reload that shows the change.
      if (card.state !== 'undone' && !card.el.querySelector('.' + NS + '-round-acts')) {
        const acts = card.files?.length ? undoControl(card.key ?? e.round, card.files) : document.createElement('div');
        acts.className = NS + '-round-acts';
        if (card.compare) {
          const compare = document.createElement('button');
          compare.type = 'button';
          compare.dataset.act = 'compare-round';
          compare.innerHTML = COMPARE_ICON + 'Compare';
          compare.title = 'Slide between the page before this round and after it';
          compare.addEventListener('click', () => toggleCompare(compare, card.key));
          acts.prepend(compare);
        }
        if (acts.firstChild) card.el.appendChild(acts);
      }
      return true;
    }

    if (e.event === 'undone') {
      const card = roundCard(e.round);
      if (!card) return false;
      addToCard(card, item({
        lane: 'you', text: 'Undid this round', tone: 'warn', at: e.at,
        detail: plural(e.files?.length ?? 0, 'file') + ' put back as they were',
      }));
      card.el.querySelector('.' + NS + '-round-acts')?.remove();
      for (const f of card.el.querySelectorAll('.' + NS + '-file')) f.classList.add(NS + '-gone');
      setCard(card, 'undone');
      return true;
    }

    if (e.event === 'rejected') {
      const card = [...cards].reverse().find((c) => c.state === 'ready' || c.state === 'sentback') ?? last;
      if (!card) return false;
      addToCard(card, item({ lane: 'you', text: 'Sent back', detail: quote(e.comment), tone: 'warn', at: e.at }));
      setCard(card, 'sentback');
      return true;
    }

    const row = consoleLine(e);
    if (!row) return false;
    /*
      A card holds its own round's steps and nothing else. A message, an audit
      or a preview is said to the window, and inside the last card it folded
      away with that card — by hand, or by itself the moment the next round
      began — before anyone had read it.
    */
    const owner = e.event === 'claimed' ? cardOfTask.get(e.taskId) : null;
    const parent = owner ? owner.body : lines;
    // A message to the same speaker as the line before it is a new paragraph,
    // not a new header.
    const prev = parent.lastElementChild;
    if (
      !('step' in row.dataset) &&
      prev?.classList.contains(NS + '-line') &&
      !('step' in prev.dataset) &&
      prev.dataset.kind === row.dataset.kind && prev.dataset.author === row.dataset.author
    ) {
      row.classList.add(NS + '-cont');
    }
    parent.appendChild(row);
    return true;
  }

  /*
    On a narrow window the rail is a sheet, not a column.

    It took clamp(300px, 24vw, 480px) at every size, so a 390px phone gave the
    app 90px — and reviewing a site's mobile layout is the commonest reason to
    narrow the window at all. Below 900px the rail takes no width (the media
    query zeroes --ayna-rail-inset, so the page follows without any script),
    and opens over the page as a drawer from the left, under the bar, from the
    Activity button at the bar's left end. The button's dot says whose move it
    is when a round is waiting.
  */
  function buildDrawer() {
    if (scrim) return;
    scrim = document.createElement('div');
    scrim.className = NS + '-scrim';
    scrim.setAttribute('data-ayna', '1');
    scrim.addEventListener('click', () => setDrawer(false));
    // Same layer as the drawer, so order decides: the backdrop goes just before it.
    document.documentElement.insertBefore(scrim, consoleEl);
  }

  function setDrawer(open) {
    if (!consoleEl) return;
    drawerOpen = open;
    // A spine has no room for the log; the drawer is always the full rail.
    if (open && consoleMin) setConsoleMinimised(false);
    for (const el of [consoleEl, scrim]) el?.classList.toggle(NS + '-open', open);
    if (bar) bar.dataset.drawer = open ? 'open' : '';
    bar?.querySelector('[data-act=activity]')?.setAttribute('aria-expanded', String(open));
    if (open) pumpConsole();
  }

  /*
    The ⋯ menu, the Tasks panel and the drawer close the way any menu does:
    Escape, or a press anywhere outside them. Only their own buttons closed
    them, so a menu or the task list stayed over the page while the user went
    back to judging it.
  */
  /** Open or close the ⋯ menu, from wherever; true when that changed anything. */
  function setMenu(open) {
    const menu = bar?.querySelector('.' + NS + '-overflow');
    if (!menu || menu.classList.contains(NS + '-open') === open) return false;
    menu.classList.toggle(NS + '-open', open);
    bar.querySelector('[data-act=overflow]')?.setAttribute('aria-expanded', String(open));
    return true;
  }
  function closeLayers() {
    if (setMenu(false)) return true;
    if (closeCompare()) return true;
    if (panel) {
      closePanel();
      return true;
    }
    if (drawerOpen) {
      setDrawer(false);
      bar?.querySelector('[data-act=activity]')?.focus();
      return true;
    }
    return false;
  }
  document.addEventListener(
    'pointerdown',
    (e) => {
      const t = e.target;
      // A press on what opened it is left to that button, which toggles it.
      if (!t.closest?.('.' + NS + '-overflow, [data-act=overflow]')) setMenu(false);
      if (panel && !panel.contains(t) && !t.closest?.('[data-act=tasks], [data-act=earlier]')) closePanel();
    },
    true,
  );

  /** The Activity button's dot: whose move it is, when that is anyone's. */
  function updateActivity() {
    if (!bar) return;
    const card = cards.at(-1);
    const state = card?.state;
    bar.dataset.activity = state === 'ready' || state === 'waiting' ? state : '';
    let label = 'Activity';
    if (state === 'ready') label += ' — your turn';
    if (state === 'waiting') label += ' — ' + card.el.querySelector('.' + NS + '-pill').textContent;
    bar.querySelector('[data-act=activity]')?.setAttribute('aria-label', label);
  }

  function setConsoleMinimised(min) {
    consoleMin = min;
    if (!consoleEl) return;
    consoleEl.classList.toggle(NS + '-min', min);
    // The icon is the same either way; which way it goes is in its label.
    const fold = consoleEl.querySelector('[data-act=fold]');
    const label = min ? 'Show activity' : 'Hide activity';
    fold.title = label;
    fold.setAttribute('aria-label', label);
    fold.setAttribute('aria-expanded', String(!min));
    try {
      sessionStorage.setItem('ayna-console', min ? 'min' : 'open');
    } catch {
      // Not being able to remember the preference is not worth failing over.
    }
    reserveForBar();
  }

  /*
    Colour is how you tell one agent from another at a glance, so it has to be
    the same colour every time for the same name. Hashing the name gives that for
    free and needs no registry of who exists.
  */
  const AGENT_COLOURS = ['var(--ayna-agent, #c9a2e8)', '#4795c4', 'var(--ayna-ayna, #79d4c0)', 'var(--ayna-warn, #e0a458)', 'var(--ayna-you, #e8b478)', '#f0561f'];
  const agentColour = (name) => {
    let n = 0;
    for (let i = 0; i < name.length; i++) n = (n * 31 + name.charCodeAt(i)) >>> 0;
    return AGENT_COLOURS[n % AGENT_COLOURS.length];
  };

  async function pumpAgents() {
    if (!consoleEl || !window.__aynaAgents) return;
    const agents = await window.__aynaAgents().catch(() => []);
    const strip = consoleEl.querySelector('.' + NS + '-agents');
    if (!strip) return;

    if (!agents.length) {
      strip.textContent = '';
      return;
    }
    strip.textContent = '';
    for (const a of agents) {
      const chip = document.createElement('span');
      chip.className = NS + '-agent';
      if (a.working || a.tasks.length) chip.classList.add(NS + '-busy');
      const doing = a.listening ? 'listening' : 'working';
      const dot = document.createElement('i');
      dot.style.background = agentColour(a.agent);
      const name = document.createElement('b');
      name.textContent = a.tool ? agentName(a.tool) : a.agent;
      const what = document.createElement('span');
      what.textContent = a.tasks.length ? a.tasks.map((t) => t.id).join(', ') : doing;
      chip.title =
        a.tasks.map((t) => `${t.id}: ${t.comment ?? ''}`).join('\n') ||
        (a.listening ? 'listening for this round' : 'working on this round');
      chip.appendChild(dot);
      chip.appendChild(name);
      chip.appendChild(what);
      strip.appendChild(chip);
    }
  }

  /*
    The activity shows this window only, so the past gets one line: how many
    windows came before, and how much they left open. "Show" opens the task
    list, which already groups that work by page.
  */
  async function pumpEarlier() {
    if (!consoleEl || !window.__aynaEarlier) return;
    const el = consoleEl.querySelector('.' + NS + '-earlier');
    const { windows = 0, open = 0 } = (await window.__aynaEarlier().catch(() => null)) ?? {};
    el.hidden = !windows && !open;
    if (el.hidden) return;
    const parts = ['Earlier'];
    if (windows) parts.push(plural(windows, 'window'));
    parts.push(open ? plural(open, 'note') + ' still open' : 'nothing left open');
    el.querySelector('span').textContent = parts.join(' · ');
    el.querySelector('button').hidden = !open;
  }

  /*
    One read of the feed at a time. The timer and an action that pumps straight
    away can overlap, and two reads from the same cursor would draw the same
    events twice.
  */
  let pumping = false;
  async function pumpConsole() {
    if (!consoleEl || !window.__aynaFeed || pumping) return;
    pumping = true;
    try {
      await readFeed();
    } finally {
      pumping = false;
      frameIsReady('feed');
    }
  }

  async function readFeed() {
    if (myTab === undefined) myTab = (await window.__aynaState?.().catch(() => null))?.tab ?? null;
    const events = await window.__aynaFeed(consoleSeq).catch(() => []);
    if (!events || !events.length) return;
    // A verdict on carried-over work changes what the earlier line owes.
    if (events.some((e) => e.event === 'task')) pumpEarlier();
    if (events.some(e => e.event === 'task' && e.status === 'proposed')) {
      const count = await window.__aynaCount?.().catch(() => null);
      if (count > state.seq) {
        state.seq = count;
        refreshCount();
      }
      await refreshTaskCount();
      if (state.phase === 'review') await renderReview();
    }

    const lines = consoleEl.querySelector('.' + NS + '-console-lines');
    // Only follow the tail when the reader is already at it; yanking someone back
    // down while they are reading further up is the reason logs get closed.
    const atBottom = lines.scrollHeight - lines.scrollTop - lines.clientHeight < 40;
    /*
      The empty state goes when something is shown, not when something arrives.
      The stream also carries bookkeeping the rail never renders, and clearing on
      that left the rail blank from the first second — the very "panel that
      failed to load" the empty state exists to prevent.
    */
    const clearEmpty = () => lines.querySelector('.' + NS + '-empty')?.remove();
    for (const e of events) {
      consoleSeq = Math.max(consoleSeq, e.seq ?? 0);
      // The same stream that carries messages carries these; no second channel.
      if (e.event === 'preview') startPreview(e);
      if (renderEvent(e, lines)) clearEmpty();
    }
    while (lines.children.length > 300) lines.removeChild(lines.firstChild);
    if (atBottom) lines.scrollTop = lines.scrollHeight;
  }

  /*
    How see-through the rail can afford to be.

    Transparency is not a look, it is an average with whatever is underneath.
    Over kormo's near-black canvas 72% reads as glass; over a white landing page
    the same 72% averages to #4e4e4e — a flat grey slab that reads as a panel
    which failed to load, which is exactly what a screenshot of it showed.

    So the tint follows the page: dark behind, stay see-through; light behind,
    take enough opacity to still be dark. Measured off the first ancestor that
    actually paints a background, the same way the contrast checks resolve a
    backdrop, because `transparent` on body tells you nothing.
  */
  function setRailTint() {
    const paints = (c) => c && c !== 'transparent' && !/^rgba\(0, 0, 0, 0\)$/.test(c);
    let el = document.body;
    let colour = null;
    while (el && !colour) {
      const bg = getComputedStyle(el).backgroundColor;
      if (paints(bg)) colour = bg;
      el = el.parentElement;
    }
    const m = /rgba?\(([^)]+)\)/.exec(colour ?? '');
    // No painted backdrop at all: the browser's own white is what shows.
    const [r, g, b] = m ? m[1].split(',').map(Number) : [255, 255, 255];
    const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

    // 72% over something dark, ramping to 94% over white.
    const tint = Math.round(72 + Math.max(0, Math.min(1, lum)) * 22);
    document.documentElement.style.setProperty('--ayna-rail-tint', tint + '%');
  }

  function buildConsole() {
    if (consoleEl || !window.__aynaFeed) return;
    consoleEl = document.createElement('div');
    consoleEl.className = NS + '-console';
    consoleEl.setAttribute('data-ayna', '1');
    if (holdingFrame) consoleEl.style.visibility = 'hidden';
    consoleEl.innerHTML =
      '<div class="' + NS + '-console-head">' +
        '<span class="' + NS + '-dotlive"></span><span class="' + NS + '-console-title">Activity</span>' +
        '<span class="' + NS + '-spacer"></span>' +
        DASH_BUTTON +
        '<button data-act="fold">' + RAIL_ICON + '</button>' +
        '<span class="' + NS + '-agents"></span>' +
      '</div>' +
      '<div class="' + NS + '-earlier" hidden><span></span><button data-act="earlier">Show</button></div>' +
      /*
        An empty rail has to say it is empty.

        Before anything happens this is 700px of flat ground between a header
        and an input, which reads as a panel that failed to load rather than one
        with nothing in it yet. It is also the first thing anyone sees, so it is
        the cheapest place to say what the three modes do — the information a
        first-time user needs at exactly the moment they have it least.

        It is removed by the first real line, and never comes back.
      */
      '<div class="' + NS + '-console-lines">' +
        '<div class="' + NS + '-empty">' +
          '<p class="' + NS + '-empty-lead">Nothing yet.</p>' +
          '<dl>' +
            '<dt>Comment</dt><dd>click anything, say what should change</dd>' +
            '<dt>Draw</dt><dd>drag a box round an area instead</dd>' +
            '<dt>Move</dt><dd>drag to reorder, to show the layout you meant</dd>' +
            '<dt>Browse</dt><dd>use the app normally, links and all</dd>' +
          '</dl>' +
          '<p class="' + NS + '-empty-foot">Work lands here as it happens — yours and every agent\'s.</p>' +
        '</div>' +
      '</div>' +
      '<div class="' + NS + '-console-say">' +
        '<div class="' + NS + '-say-box">' +
          '<input placeholder="Write a message" />' +
          '<button data-act="say" title="Send (Enter)" aria-label="Send">↑</button>' +
        '</div>' +
      '</div>';
    const grip = document.createElement('div');
    grip.className = NS + '-grip';
    grip.title = 'Drag to resize · double-click to reset';
    consoleEl.appendChild(grip);
    wireGrip(grip);
    setRailWidth(parseInt(railWidth, 10) || 0);
    document.documentElement.appendChild(consoleEl);
    setRailTint();

    consoleEl.querySelector('[data-act=fold]').addEventListener('click', () => setConsoleMinimised(!consoleMin));
    consoleEl.querySelector('[data-act=dashboard]').addEventListener('click', (ev) => openDashboard(ev.currentTarget));
    buildDrawer();
    consoleEl.querySelector('[data-act=earlier]').addEventListener('click', () => togglePanel());

    const input = consoleEl.querySelector('input');
    const send = async () => {
      const text = input.value.trim();
      if (!text || !window.__aynaSay) return;
      input.value = '';
      await window.__aynaSay(text).catch(() => {});
      pumpConsole();
    };
    consoleEl.querySelector('[data-act=say]').addEventListener('click', send);
    input.addEventListener('keydown', (ev) => {
      // Typing here must never reach the page underneath, which is in comment
      // mode and would treat every keystroke as a shortcut.
      ev.stopPropagation();
      if (ev.key === 'Enter') send();
    });

    /*
      The console grows as lines arrive, so the space kept for it has to follow.

      Reserving once at build time meant measuring an empty panel: the page was
      given back the room for a header, then the first few lines pushed the
      console up over content that had already been laid out under it.
    */
    if (typeof ResizeObserver === 'function') {
      new ResizeObserver(() => reserveForBar()).observe(consoleEl);
    }

    setConsoleMinimised(consoleMin);
    pumpEarlier();
    pumpConsole();
    clearInterval(consoleTimer);
    consoleTimer = setInterval(() => {
      pumpConsole();
      pumpAgents();
    }, 1000);
    pumpAgents();
  }

  /*
    The task list.

    Markers only exist on the page you are standing on, so work raised on another
    route was invisible — you had to remember it was there. This lists everything
    still owed across the project, says which page each belongs to, and takes you
    there.
  */
  let panel = null;

  function closePanel() {
    if (panel) {
      panel.remove();
      panel = null;
    }
  }

  const samePage = (url) => (url ?? '').split('#')[0] === location.href.split('#')[0];

  /*
    Hung from the bar the way the ⋯ menu is, 6px under it. It used the bar's
    safe zone plus 8, which left 20px of page between the panel and the button
    that opened it, so it read as something floating loose rather than as that
    button's menu.
  */
  /*
    Ask Node to write the dashboard and bring its tab forward. A failure says
    why on the button rather than vanishing: a dashboard that would not open is
    something the user pressed and is waiting on.
  */
  async function openDashboard(btn) {
    if (!window.__aynaDashboard || (btn && btn.dataset.busy)) return;
    if (btn) btn.dataset.busy = '1';
    const res = await window.__aynaDashboard().catch((err) => ({ ok: false, error: String(err && err.message || err) }));
    if (btn) {
      delete btn.dataset.busy;
      btn.title = res && res.ok ? 'Every task, page and agent in this project — opens in a new tab' : 'Could not open the dashboard: ' + ((res && res.error) || 'unknown');
    }
  }

  function placePanel() {
    const under = bar ? Math.round(bar.getBoundingClientRect().bottom) : 0;
    panel.style.top = under + 6 + 'px';
    panel.style.maxHeight = Math.max(200, viewportH() - under - 18) + 'px';
  }

  async function togglePanel() {
    if (panel) {
      closePanel();
      return;
    }
    if (!window.__aynaList) return;
    const tasks = await window.__aynaList().catch(() => []);

    panel = document.createElement('div');
    panel.className = NS + '-panel';
    panel.setAttribute('data-ayna', '1');
    /*
      Below the bar, not behind it.

      The panel opened at top:16px while the bar occupies the first 52, so its
      header — the title, the count and the only close button — was hidden
      underneath. The list appeared to start with a stray URL and to have no way
      out of it.
    */
    placePanel();

    const pending = tasks.filter((t) => t.status !== 'approved').length;
    panel.innerHTML =
      '<div class="' + NS + '-panel-head">Tasks · ' + pending + ' pending' +
      '<button data-act="panel-dashboard" class="' + NS + '-panel-dash" title="Every task in this project, in a new tab">All in Dashboard ↗</button>' +
      '<button data-act="close-panel" title="Close">×</button></div>' +
      '<div class="' + NS + '-panel-list"></div>';
    document.documentElement.appendChild(panel);
    panel.querySelector('[data-act=close-panel]').addEventListener('click', closePanel);
    panel.querySelector('[data-act=panel-dashboard]').addEventListener('click', (ev) => openDashboard(ev.currentTarget));

    const list = panel.querySelector('.' + NS + '-panel-list');
    if (!tasks.length) {
      list.innerHTML = '<div class="' + NS + '-empty">Nothing raised yet.</div>';
      return;
    }

    // This page first — that is what you can act on without going anywhere.
    const groups = new Map();
    for (const t of tasks) {
      const key = (t.url ?? '').split('#')[0] || '(unknown)';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(t);
    }
    const keys = [...groups.keys()].sort((a, b) => (samePage(b) ? 1 : 0) - (samePage(a) ? 1 : 0));

    for (const key of keys) {
      const head = document.createElement('div');
      head.className = NS + '-group';
      let label;
      try {
        label = new URL(key).pathname || '/';
      } catch {
        label = key;
      }
      head.textContent = samePage(key) ? 'On this page' : label;
      head.title = key;
      list.appendChild(head);

      for (const t of groups.get(key)) {
        const row = document.createElement('div');
        row.className = NS + '-task';
        row.dataset.status = t.status;
        row.innerHTML =
          '<span class="' + NS + '-dot"></span>' +
          '<span class="' + NS + '-task-text"><span class="' + NS + '-t"></span>' +
          '<div class="' + NS + '-task-meta"></div></span>' +
          taskActs(t);
        row.querySelector('.' + NS + '-t').textContent = t.comment || '(no text)';
        /*
          Only say the status when it is worth saying. Every row read "open"
          underneath it, which is what being in a list of outstanding work already
          means — three identical grey labels carrying nothing.
        */
        const notable = t.status !== 'open';
        row.querySelector('.' + NS + '-task-meta').textContent = [
          t.status === 'proposed' ? 'Suggested by ' + author(t.source).who : notable ? t.status.replace(/_/g, ' ') : '',
          t.kind && t.kind !== 'comment' ? t.kind : '',
        ].filter(Boolean).join(' · ');
        list.appendChild(row);

        row.addEventListener('click', () => {
          if (!samePage(t.url)) {
            // Go to where it was raised; the overlay comes back with it.
            location.href = t.url;
            return;
          }
          closePanel();
          revealOnPage(t);
        });

        row.querySelector('[data-act=ok]')?.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          await window.__aynaResolve(t.id, 'approved');
          closePanel();
          togglePanel();
          if (state.phase === 'review') renderReview().then(updateReviewBar);
          refreshTaskCount();
        });
        row.querySelector('[data-act=no]')?.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          await window.__aynaResolve(t.id, 'rejected');
          closePanel();
          togglePanel();
          if (state.phase === 'review') renderReview().then(updateReviewBar);
          refreshTaskCount();
        });
        row.querySelector('[data-act=edit]')?.addEventListener('click', (ev) => {
          ev.stopPropagation();
          openEditor(t, t.rect);
        });
        row.querySelector('[data-act=remove]')?.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          await removeComment(t.id);
          closePanel();
          togglePanel();
        });
      }
    }
  }

  // Unsent notes can be edited or removed; only work Claude has had gets a verdict.
  function taskActs(t) {
    if (t.status === 'approved') return '';
    const button = (act, label, glyph, no) =>
      '<button data-act="' + act + '"' + (no ? ' class="' + NS + '-no"' : '') +
      ' title="' + label + '" aria-label="' + label + '">' + glyph + '</button>';
    return '<span class="' + NS + '-task-acts">' +
      (t.sent
        ? button('ok', 'Looks right', '✓') + button('no', 'Needs work', '✕', true)
        : button('edit', 'Edit this comment', '✎') + button('remove', 'Remove this comment', '✕', true)) +
      '</span>';
  }

  /** Scroll to a task's element and make it obvious which one it is. */
  function revealOnPage(t) {
    const el = findTarget(t);
    if (el) {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      el.classList.add(NS + '-flash');
      setTimeout(() => el.classList.remove(NS + '-flash'), 2400);
      return;
    }
    // The element may be gone after an edit; fall back to where it was.
    if (t.rect) window.scrollTo({ top: Math.max(0, t.rect.y - 120), behavior: 'smooth' });
  }

  async function refreshTaskCount() {
    if (!bar || !window.__aynaList) return;
    const el = bar.querySelector('[data-act=tasks]');
    if (!el) return;
    const tasks = await window.__aynaList().catch(() => []);
    const pending = tasks.filter((t) => t.status !== 'approved').length;
    /*
      Only the count changes. Rewriting the button's markup on every task
      update re-parsed its icon and replaced the elements under a resting
      pointer, for a number that was usually the same as before.
    */
    let chip = el.querySelector('.' + NS + '-chip');
    if (!pending) chip?.remove();
    else {
      chip ??= Object.assign(el.appendChild(document.createElement('span')), { className: NS + '-chip' });
      if (chip.textContent !== String(pending)) chip.textContent = String(pending);
    }
    el.setAttribute('aria-label', pending ? `Tasks, ${pending} pending` : 'Tasks');
    fitBar();
  }

  /*
    Started last, on purpose.

    Calling this up with setPhase put it before its own state was declared — the
    let bindings below are in the temporal dead zone until execution reaches
    them, so the whole overlay threw on init and no chrome appeared at all. It
    needs nothing from the phases, so it goes at the end where everything exists.
  */
  buildConsole();

  // Called by Node at the end of the close countdown.
  window.__aynaCleanup = cleanup;
  function cleanup() {
    clearInterval(consoleTimer);
    consoleEl?.remove();
    consoleEl = null;
    closePanel();
    closeCompare();
    clearReview();
    if (hl) hl.remove();
    if (bar) bar.remove();
    for (const p of state.pins) p.remove();
    closePopover();
  }
})();
