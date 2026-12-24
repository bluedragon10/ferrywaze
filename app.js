// ferrywaze — Official GTFS real-time scheduler, subwaze-style HUD,
// directions router, ride-along follow HUD, layers & report UI.

(function () {
  const DATA = window.FERRYWAZE_DATA;
  const ROUTE_BY_ID = Object.fromEntries(DATA.routes.map((r) => [r.id, r]));
  const FERRY_STOPS = Object.values(DATA.stops)
    .filter((s) => s.isFerry)
    .sort((a, b) => a.name.localeCompare(b.name));

  // Service alerts derived from real NYC & NJ ferry network facts
  const SERVICE_ALERTS = [
    {
      id: "er-peak",
      routes: ["ER"],
      kind: "Peak service",
      summary: "Weekday rush hours split East River into ER-A and ER-B skip-stop runs between Hunters Point South and Wall St / Pier 11."
    },
    {
      id: "nyww-cross-hudson",
      routes: ["NW_11", "NW_15", "NW_16", "NW_23"],
      kind: "NY Waterway live",
      summary: "Cross-Hudson service connects Edgewater, Port Imperial, Lincoln Harbor, Hoboken, Paulus Hook, Liberty Harbor, and Port Liberté to Manhattan."
    },
    {
      id: "bayshore-wkdy",
      routes: ["NW_60", "NW_69", "SS"],
      kind: "Jersey Shore",
      summary: "Belford (60) and South Amboy (69) run weekday commuter schedules; Seastreak (SS) serves Highlands & Atlantic Highlands daily."
    },
    {
      id: "rs-merged",
      routes: ["RS"],
      kind: "Route update",
      summary: "Rockaway-Soundview operates as a combined line linking Ferry Point Park, Soundview, Midtown, Wall St / Pier 11, Sunset Park, and Rockaway."
    },
    {
      id: "rockaway-shuttle",
      routes: ["RES", "RWS", "RS"],
      kind: "Free shuttle",
      summary: "Connecting Rockaway East (RES) and West (RWS) shuttle buses meet peak weekday arrivals at Beach 108th St."
    }
  ];

  // Waze-style crowdsourced report options
  const REPORT_SAFETY = [
    { id: "chop", label: "Rough chop", emoji: "🌊" },
    { id: "crowd", label: "Pier crowded", emoji: "👥" },
    { id: "unruly", label: "Unruly rider", emoji: "⚠️" },
    { id: "medical", label: "Medical issue", emoji: "🩺" },
    { id: "bikes", label: "Bike rack full", emoji: "🚲" },
    { id: "lost", label: "Lost item", emoji: "🎒" }
  ];
  const REPORT_COMFORT = [
    { id: "cold", label: "Freezing deck", emoji: "🥶" },
    { id: "packed", label: "Packed cabin", emoji: "🧍" },
    { id: "spray", label: "Wet spray", emoji: "💦" },
    { id: "slow", label: "Slow boarding", emoji: "⏳" },
    { id: "views", label: "Clear views", emoji: "✨" },
    { id: "delayed", label: "Delayed", emoji: "🕒" }
  ];

  // ===== Geo & Shape Math =====
  const DEG2RAD = Math.PI / 180;
  function haversineMeters(lon1, lat1, lon2, lat2) {
    const R = 6371000;
    const dLat = (lat2 - lat1) * DEG2RAD;
    const dLon = (lon2 - lon1) * DEG2RAD;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(lat1 * DEG2RAD) * Math.cos(lat2 * DEG2RAD) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function calcBearing(lon1, lat1, lon2, lat2) {
    const phi1 = lat1 * DEG2RAD;
    const phi2 = lat2 * DEG2RAD;
    const dLon = (lon2 - lon1) * DEG2RAD;
    const y = Math.sin(dLon) * Math.cos(phi2);
    const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
    return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  }

  // Precompute cumulative distances along every rounded GTFS shape polyline
  const BUS_SHAPE_IDS = new Set(
    DATA.schedules.weekday
      .filter((t) => ROUTE_BY_ID[t.r] && ROUTE_BY_ID[t.r].type === "bus")
      .map((t) => t.sh)
  );
  const SHAPE_META = {};
  for (const [sid, rawPts] of Object.entries(DATA.shapes)) {
    const fillet = BUS_SHAPE_IDS.has(sid) ? 35 : 185;
    const pts = window.roundShapeCoords ? window.roundShapeCoords(rawPts, fillet) : rawPts;
    const cum = [0];
    for (let i = 1; i < pts.length; i++) {
      cum.push(cum[i - 1] + haversineMeters(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]));
    }
    SHAPE_META[sid] = { pts, cum, total: cum[cum.length - 1] || 1 };
  }

  // Project stop coordinates to nearest distance along a shape polyline
  function projectStopOnShape(shapeId, stopId, minDist = 0) {
    const meta = SHAPE_META[shapeId];
    const stop = DATA.stops[stopId];
    if (!meta || !stop) return minDist;
    let bestDist = minDist;
    let bestErr = Infinity;
    for (let i = 0; i < meta.pts.length - 1; i++) {
      const [x1, y1] = meta.pts[i];
      const [x2, y2] = meta.pts[i + 1];
      const segLen = meta.cum[i + 1] - meta.cum[i];
      if (segLen <= 0.1) continue;
      // Local equirectangular projection for fast accurate segment snapping
      const cosLat = Math.cos(stop.lat * DEG2RAD);
      const vx = (x2 - x1) * cosLat;
      const vy = y2 - y1;
      const wx = (stop.lon - x1) * cosLat;
      const wy = stop.lat - y1;
      const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / (vx * vx + vy * vy || 1e-12)));
      const dOnShape = meta.cum[i] + t * segLen;
      if (dOnShape < minDist - 120) continue;
      const px = x1 + t * (x2 - x1);
      const py = y1 + t * (y2 - y1);
      const err = haversineMeters(px, py, stop.lon, stop.lat);
      if (err < bestErr) {
        bestErr = err;
        bestDist = dOnShape;
      }
    }
    return bestDist;
  }

  // Pre-project every trip's stop sequence onto its shape distance
  const TRIP_STOP_DISTS = new Map();
  function getTripStopDists(trip) {
    const key = trip.sh + ":" + trip.s.map((x) => x[0]).join(",");
    let arr = TRIP_STOP_DISTS.get(key);
    if (!arr) {
      arr = [];
      let prev = 0;
      for (const [sid] of trip.s) {
        const d = projectStopOnShape(trip.sh, sid, prev);
        arr.push(d);
        prev = d;
      }
      TRIP_STOP_DISTS.set(key, arr);
    }
    return arr;
  }

  // Sample [lon, lat, bearing] at distance d along shape with smooth lookahead heading
  function sampleShapePoint(meta, dist) {
    const d = Math.max(0, Math.min(meta.total, dist));
    let idx = 0;
    while (idx < meta.cum.length - 2 && meta.cum[idx + 1] < d) idx++;
    const d0 = meta.cum[idx];
    const d1 = meta.cum[idx + 1];
    const t = d1 > d0 ? (d - d0) / (d1 - d0) : 0;
    const [lon1, lat1] = meta.pts[idx];
    const [lon2, lat2] = meta.pts[idx + 1];
    return { lon: lon1 + (lon2 - lon1) * t, lat: lat1 + (lat2 - lat1) * t, lon1, lat1, lon2, lat2 };
  }

  function sampleShape(shapeId, dist) {
    const meta = SHAPE_META[shapeId];
    if (!meta) return { lon: -74.006, lat: 40.703, bearing: 0 };
    const p = sampleShapePoint(meta, dist);
    // Smooth tangent across +/- 22m so ferries curve naturally around bends
    const back = sampleShapePoint(meta, dist - 22);
    const ahead = sampleShapePoint(meta, dist + 22);
    const bearing =
      Math.abs(ahead.lon - back.lon) + Math.abs(ahead.lat - back.lat) > 1e-7
        ? calcBearing(back.lon, back.lat, ahead.lon, ahead.lat)
        : calcBearing(p.lon1, p.lat1, p.lon2, p.lat2);
    return { lon: p.lon, lat: p.lat, bearing };
  }

  function sliceShape(shapeId, dStart, dEnd) {
    const meta = SHAPE_META[shapeId];
    if (!meta) return [];
    const a = sampleShape(shapeId, dStart);
    const b = sampleShape(shapeId, dEnd);
    const pts = [[a.lon, a.lat]];
    for (let i = 0; i < meta.pts.length; i++) {
      if (meta.cum[i] > dStart + 1 && meta.cum[i] < dEnd - 1) {
        pts.push(meta.pts[i]);
      }
    }
    pts.push([b.lon, b.lat]);
    return pts;
  }

  // ===== Time helpers (America/New_York) =====
  function getNYNow() {
    const now = new Date();
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      second: "2-digit",
      hour12: false
    }).formatToParts(now);
    const get = (t) => parts.find((p) => p.type === t)?.value || "";
    const hh = parseInt(get("hour"), 10) % 24;
    const mm = parseInt(get("minute"), 10);
    const ss = parseInt(get("second"), 10);
    const ms = now.getMilliseconds();
    const wk = get("weekday");
    const isWeekend = wk === "Sat" || wk === "Sun";
    const secOfDay = hh * 3600 + mm * 60 + ss;
    return {
      secOfDay,
      secFloat: secOfDay + ms / 1000,
      weekday: wk,
      month: get("month"),
      day: get("day"),
      isWeekend
    };
  }

  function formatSecClock(sec) {
    const wrapped = ((Math.floor(sec) % 86400) + 86400) % 86400;
    const h24 = Math.floor(wrapped / 3600);
    const m = Math.floor((wrapped % 3600) / 60);
    const ampm = h24 >= 12 ? "PM" : "AM";
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return `${h12}:${String(m).padStart(2, "0")} ${ampm}`;
  }

  function formatEta(diffSec) {
    if (diffSec <= 45) return "now";
    const mins = Math.round(diffSec / 60);
    return `${mins} min`;
  }

  // ===== Application State =====
  const state = {
    view: "overview", // overview | routes | routeDetail | landing | vessel | directions | alerts | report | about
    history: [],
    selectedRouteId: null,
    selectedStopId: null,
    selectedVehicleId: null,
    followVehicleId: null,
    reportTarget: null, // { type: 'stop'|'vessel', id, label, lon, lat }
    expandTailStops: false,
    dirFrom: "87", // Wall St/Pier 11
    dirTo: "89",   // Astoria
    dirOptions: [],
    activeDirIdx: null,
    searchQuery: "",
    layers: { nycferry: true, nyww: true, njregional: true, buses: true, piers: true, landmarks: true },
    soloLayer: null,
    previewSec: null, // null = real live NYC time
    previewWeekend: null,
    savedStops: JSON.parse(localStorage.getItem("ferrywaze_saved") || '["87","17"]'),
    recentStops: JSON.parse(localStorage.getItem("ferrywaze_recent") || '["87"]'),
    reports: [],
    vessels: [],
    layersOpen: false,
    timeOpen: false,
    polarMode: false
  };

  function getActiveClock() {
    const ny = getNYNow();
    if (state.previewSec !== null) {
      const isWk = state.previewWeekend !== null ? state.previewWeekend : ny.isWeekend;
      return {
        sec: state.previewSec,
        secFloat: state.previewSec,
        isWeekend: isWk,
        isLive: false,
        label: `${formatSecClock(state.previewSec)} · Preview`
      };
    }
    return {
      sec: ny.secOfDay,
      secFloat: ny.secFloat,
      isWeekend: ny.isWeekend,
      isLive: true,
      label: `${formatSecClock(ny.secOfDay)} · ${ny.weekday}, ${ny.month} ${ny.day}`
    };
  }

  function getTrips(isWeekend) {
    return isWeekend ? DATA.schedules.weekend : DATA.schedules.weekday;
  }

  // Compute all active vehicles at time `sec`
  function computeActiveVehicles(sec, isWeekend) {
    const trips = getTrips(isWeekend);
    const out = [];

    for (const trip of trips) {
      const stops = trip.s;
      if (!stops || stops.length < 2) continue;
      const startSec = stops[0][2] - 45; // Show vessel docked briefly before departure
      const endSec = stops[stops.length - 1][1] + 25;
      if (sec < startSec || sec > endSec) continue;

      const route = ROUTE_BY_ID[trip.r];
      if (!route) continue;
      const dists = getTripStopDists(trip);

      // Find current leg
      let prevIdx = 0;
      let nextIdx = 1;
      let docked = false;
      let legPct = 0;
      let curDist = dists[0];

      if (sec <= stops[0][2]) {
        docked = true;
        prevIdx = 0;
        nextIdx = 0;
        curDist = dists[0];
        legPct = 0;
      } else if (sec >= stops[stops.length - 1][1]) {
        docked = true;
        prevIdx = stops.length - 1;
        nextIdx = stops.length - 1;
        curDist = dists[dists.length - 1];
        legPct = 1;
      } else {
        for (let i = 0; i < stops.length - 1; i++) {
          const dep = stops[i][2];
          const arr = stops[i + 1][1];
          const nextDep = stops[i + 1][2];
          if (sec >= dep && sec <= arr) {
            prevIdx = i;
            nextIdx = i + 1;
            const span = Math.max(1, arr - dep);
            legPct = Math.max(0, Math.min(1, (sec - dep) / span));
            curDist = dists[i] + (dists[i + 1] - dists[i]) * legPct;
            docked = false;
            break;
          } else if (sec > arr && sec <= nextDep) {
            prevIdx = i + 1;
            nextIdx = i + 1;
            curDist = dists[i + 1];
            legPct = 1;
            docked = true;
            break;
          }
        }
      }

      const pos = sampleShape(trip.sh, curDist);
      const prevStop = DATA.stops[stops[prevIdx][0]];
      const nextStop = DATA.stops[stops[nextIdx][0]];
      const distRemainingM = Math.max(0, dists[nextIdx] - curDist);
      const distMi = distRemainingM / 1609.344;
      const nextShort = window.shortenPierName(nextStop ? nextStop.name : "");

      const badgeText = docked
        ? `At ${nextShort}`
        : `${nextShort} · ${distMi < 0.08 ? "arriving" : distMi.toFixed(1) + " mi"}`;

      out.push({
        id: trip.id,
        run: trip.run,
        routeId: route.id,
        routeShort: route.shortName,
        routeName: route.longName,
        operator: route.operator || "nycferry",
        operatorName: route.operatorName || "NYC Ferry",
        type: route.type,
        color: route.color,
        textColor: route.textColor,
        headsign: trip.h,
        shapeId: trip.sh,
        stops,
        dists,
        prevIdx,
        nextIdx,
        prevStop,
        nextStop,
        docked,
        legPct,
        distMi,
        lon: pos.lon,
        lat: pos.lat,
        bearing: pos.bearing,
        badgeText
      });
    }
    return out;
  }

  // Upcoming departures at a given stop
  function getUpcomingDepartures(stopId, sec, isWeekend, limit = 10) {
    const trips = getTrips(isWeekend);
    const items = [];
    for (const trip of trips) {
      for (let i = 0; i < trip.s.length - 1; i++) {
        const [sid, arr, dep] = trip.s[i];
        if (sid !== stopId) continue;
        if (dep < sec - 45) continue;
        const route = ROUTE_BY_ID[trip.r];
        if (!route) continue;
        items.push({
          tripId: trip.id,
          route,
          dir: trip.d,
          headsign: trip.h,
          dep,
          diffSec: dep - sec,
          isActive: sec >= trip.s[0][2] - 45 && sec <= trip.s[trip.s.length - 1][1] + 25
        });
      }
    }
    items.sort((a, b) => a.dep - b.dep);
    return items.slice(0, limit);
  }

  // Real timetable Directions router (Direct + 1-transfer)
  function computeDirections(fromId, toId, sec, isWeekend) {
    if (!fromId || !toId || fromId === toId) return [];
    const trips = getTrips(isWeekend);
    const options = [];

    // 1. Direct trips
    for (const trip of trips) {
      if (trip.r === "RES" || trip.r === "RWS") continue;
      let iFrom = -1, iTo = -1;
      for (let i = 0; i < trip.s.length; i++) {
        if (trip.s[i][0] === fromId && iFrom === -1) iFrom = i;
        else if (iFrom !== -1 && trip.s[i][0] === toId) {
          iTo = i;
          break;
        }
      }
      if (iFrom !== -1 && iTo !== -1 && trip.s[iFrom][2] >= sec - 60) {
        const dists = getTripStopDists(trip);
        options.push({
          legs: [
            {
              trip,
              route: ROUTE_BY_ID[trip.r],
              fromId,
              toId,
              dep: trip.s[iFrom][2],
              arr: trip.s[iTo][1],
              stopsCount: iTo - iFrom,
              coords: sliceShape(trip.sh, dists[iFrom], dists[iTo])
            }
          ],
          dep: trip.s[iFrom][2],
          arr: trip.s[iTo][1],
          durationSec: trip.s[iTo][1] - trip.s[iFrom][2],
          transfers: 0
        });
      }
    }

    // 2. 1-transfer routes (via major NYC & NJ hubs including Pier 11, BPC/Brookfield, Midtown W 39th, Hoboken/NJT, Paulus Hook)
    const hubs = ["87", "17", "136", "138", "11", "23", "113", "118", "NW_10", "NW_17"];
    const firstLegBest = {};
    for (const trip of trips) {
      if (trip.r === "RES" || trip.r === "RWS") continue;
      const iFrom = trip.s.findIndex((x) => x[0] === fromId);
      if (iFrom === -1 || trip.s[iFrom][2] < sec - 60) continue;
      for (const hub of hubs) {
        if (hub === fromId || hub === toId) continue;
        const iHub = trip.s.findIndex((x, idx) => idx > iFrom && x[0] === hub);
        if (iHub === -1) continue;
        const arrHub = trip.s[iHub][1];
        if (!firstLegBest[hub] || arrHub < firstLegBest[hub].arr) {
          const dists = getTripStopDists(trip);
          firstLegBest[hub] = {
            trip,
            route: ROUTE_BY_ID[trip.r],
            fromId,
            toId: hub,
            dep: trip.s[iFrom][2],
            arr: arrHub,
            stopsCount: iHub - iFrom,
            coords: sliceShape(trip.sh, dists[iFrom], dists[iHub])
          };
        }
      }
    }

    for (const [hub, leg1] of Object.entries(firstLegBest)) {
      let bestLeg2 = null;
      for (const trip of trips) {
        if (trip.r === "RES" || trip.r === "RWS" || trip.r === leg1.route.id) continue;
        const iHub = trip.s.findIndex((x) => x[0] === hub && x[2] >= leg1.arr + 180);
        if (iHub === -1) continue;
        const iTo = trip.s.findIndex((x, idx) => idx > iHub && x[0] === toId);
        if (iTo === -1) continue;
        const arrDest = trip.s[iTo][1];
        if (!bestLeg2 || arrDest < bestLeg2.arr) {
          const dists = getTripStopDists(trip);
          bestLeg2 = {
            trip,
            route: ROUTE_BY_ID[trip.r],
            fromId: hub,
            toId,
            dep: trip.s[iHub][2],
            arr: arrDest,
            stopsCount: iTo - iHub,
            coords: sliceShape(trip.sh, dists[iHub], dists[iTo])
          };
        }
      }
      if (bestLeg2) {
        options.push({
          legs: [leg1, bestLeg2],
          dep: leg1.dep,
          arr: bestLeg2.arr,
          durationSec: bestLeg2.arr - leg1.dep,
          transfers: 1
        });
      }
    }

    options.sort((a, b) => a.arr - b.arr || a.transfers - b.transfers);
    // Deduplicate very similar options
    const uniq = [];
    for (const o of options) {
      const sig = o.legs.map((l) => l.route.id).join("+") + ":" + Math.round(o.dep / 600);
      if (uniq.some((u) => u.sig === sig)) continue;
      uniq.push({ ...o, sig });
      if (uniq.length >= 4) break;
    }
    return uniq;
  }

  // ===== Initialize Map =====
  const harborMap = new window.HarborMap3D("map", "map-overlay", DATA, {
    onReady() {
      const banner = document.getElementById("boot-banner");
      banner.classList.add("done");
      readHashState();
      tick();
      setInterval(tick, 1000);
      lastFrameMs = performance.now();
      requestAnimationFrame(animate);
    },
    onStopClick(stopId) {
      openLanding(stopId, true);
    },
    onVehicleClick(vehicleId) {
      openVessel(vehicleId, true);
    },
    onRouteClick(routeId) {
      openRouteDetail(routeId, true);
    },
    onBearingChange(bearing) {
      const btn = document.getElementById("btn-compass");
      const show = Math.abs(((bearing + 180) % 360) - 180) > 6;
      btn.classList.toggle("hidden", !show);
      btn.querySelector(".compass-n").style.transform = `rotate(${-bearing}deg)`;
    },
    onCameraChange() {
      writeHashState();
    }
  });

  // ===== Navigation Helpers =====
  function pushView(view) {
    if (state.view !== view) {
      state.history.push({
        view: state.view,
        selectedRouteId: state.selectedRouteId,
        selectedStopId: state.selectedStopId,
        selectedVehicleId: state.selectedVehicleId
      });
    }
    state.view = view;
  }

  function goBack() {
    closePopovers();
    if (state.followVehicleId) {
      stopFollowing();
      return;
    }
    const prev = state.history.pop();
    if (!prev) {
      state.view = "overview";
      state.selectedRouteId = null;
      state.selectedStopId = null;
      state.selectedVehicleId = null;
      state.activeDirIdx = null;
      harborMap.setSelectedRoute(null);
      harborMap.setSelectedStop(null);
      harborMap.setSelectedVehicle(null);
      harborMap.setDirectionsPath(null);
      renderCard();
      writeHashState();
      return;
    }
    state.view = prev.view;
    state.selectedRouteId = prev.selectedRouteId;
    state.selectedStopId = prev.selectedStopId;
    state.selectedVehicleId = prev.selectedVehicleId;
    harborMap.setSelectedRoute(state.selectedRouteId);
    harborMap.setSelectedStop(state.selectedStopId);
    harborMap.setSelectedVehicle(state.selectedVehicleId);
    if (state.view !== "directions") harborMap.setDirectionsPath(null);
    renderCard();
    writeHashState();
  }

  function setCardMinimized(min) {
    const card = document.getElementById("left-card");
    const mini = document.getElementById("card-mini-bar");
    const btn = document.getElementById("btn-minimize-card");
    card.classList.toggle("minimized", min);
    mini.classList.toggle("hidden", !min);
    btn.setAttribute("aria-expanded", String(!min));
  }

  function openLanding(stopId, fly = true) {
    const stop = DATA.stops[stopId];
    if (!stop) return;
    setCardMinimized(false);
    stopFollowing(true);
    pushView("landing");
    state.selectedStopId = stopId;
    state.selectedVehicleId = null;
    state.selectedRouteId = null;
    state.recentStops = [stopId, ...state.recentStops.filter((x) => x !== stopId)].slice(0, 4);
    localStorage.setItem("ferrywaze_recent", JSON.stringify(state.recentStops));
    harborMap.setSelectedRoute(null);
    harborMap.setSelectedVehicle(null);
    harborMap.setSelectedStop(stopId);
    if (fly) harborMap.flyToStop(stop);
    renderCard();
    writeHashState();
  }

  function openVessel(vehicleId, autoFollow = true) {
    const v = state.vessels.find((x) => x.id === vehicleId);
    if (!v) return;
    setCardMinimized(false);
    pushView("vessel");
    state.selectedVehicleId = vehicleId;
    state.selectedRouteId = null;
    state.selectedStopId = null;
    state.expandTailStops = false;
    harborMap.setSelectedStop(null);
    harborMap.setSelectedRoute(null);
    harborMap.setSelectedVehicle(vehicleId);
    if (autoFollow) {
      state.followVehicleId = vehicleId;
      harborMap.setFollowVehicle(vehicleId);
    }
    renderCard();
    renderFollowHud();
    writeHashState();
  }

  function stopFollowing(silent = false) {
    state.followVehicleId = null;
    harborMap.setFollowVehicle(null);
    renderFollowHud();
    if (!silent) renderCard();
    writeHashState();
  }

  function openRouteDetail(routeId, fly = true) {
    setCardMinimized(false);
    stopFollowing(true);
    pushView("routeDetail");
    state.selectedRouteId = routeId;
    state.selectedVehicleId = null;
    state.selectedStopId = null;
    harborMap.setSelectedStop(null);
    harborMap.setSelectedVehicle(null);
    harborMap.setSelectedRoute(routeId);
    if (fly) harborMap.flyToRoute(routeId);
    renderCard();
    writeHashState();
  }

  function openDirections(fromId, toId) {
    stopFollowing(true);
    pushView("directions");
    if (fromId) state.dirFrom = fromId;
    if (toId) state.dirTo = toId;
    runDirectionsSearch();
    renderCard();
  }

  function runDirectionsSearch() {
    const clk = getActiveClock();
    state.dirOptions = computeDirections(state.dirFrom, state.dirTo, clk.sec, clk.isWeekend);
    state.activeDirIdx = null;
    harborMap.setDirectionsPath(null);
  }

  function openReport(target) {
    pushView("report");
    state.reportTarget = target;
    renderCard();
  }

  function submitReport(item, group) {
    const tgt = state.reportTarget;
    if (!tgt) return;
    const rep = {
      id: Date.now() + "-" + item.id,
      label: `${item.emoji} ${item.label}`,
      group,
      lon: tgt.lon,
      lat: tgt.lat,
      targetName: tgt.name,
      expiresAt: Date.now() + 20 * 60 * 1000
    };
    state.reports = [rep, ...state.reports].slice(0, 12);
    harborMap.setReports(state.reports);
    showToast(`Reported "${item.label}" at ${tgt.name} (20 min)`);
    goBack();
  }

  // ===== Toast =====
  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2800);
  }

  // ===== UI Rendering =====
  function bulletHtml(route, extraClass = "") {
    if (!route) return "";
    return `<span class="route-bullet ${extraClass}" style="background:${route.color};color:${route.textColor}">${route.shortName}</span>`;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
  }

  let activePreview = null;
  function clearVesselPreview() {
    if (activePreview) {
      activePreview.dispose();
      activePreview = null;
    }
  }

  function renderCard() {
    const el = document.getElementById("card-content");
    if (state.view !== "vessel") clearVesselPreview();
    const clk = getActiveClock();
    const ferryCount = state.vessels.filter((v) => v.type === "ferry").length;
    const busCount = state.vessels.filter((v) => v.type === "bus").length;

    if (state.view === "overview") {
      const nycFerryRoutes = DATA.routes.filter((r) => r.operator === "nycferry" && r.type === "ferry");
      const nywwCount = DATA.routes.filter((r) => r.operator === "nyww").length;
      const njRegRoutes = DATA.routes.filter((r) => r.operator === "njregional");
      const savedChips = state.savedStops
        .map((id) => DATA.stops[id])
        .filter(Boolean)
        .map((s) => `<button class="chip-btn" data-stop="${s.id}">★ ${escapeHtml(window.shortenPierName(s.name))}</button>`)
        .join("");
      const recentChips = state.recentStops
        .filter((id) => !state.savedStops.includes(id))
        .map((id) => DATA.stops[id])
        .filter(Boolean)
        .map((s) => `<button class="chip-btn" data-stop="${s.id}">🕒 ${escapeHtml(window.shortenPierName(s.name))}</button>`)
        .join("");

      const searchMatches = state.searchQuery.trim() ? getSearchResults(state.searchQuery) : [];

      el.innerHTML = `
        <div class="wordmark-row">
          <h1 class="wordmark">ferrywaze</h1>
          <span class="wordmark-sub">NYC + NJ Harbor</span>
        </div>

        <div class="search-box">
          <svg class="search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4">
            <circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>
          </svg>
          <input id="search-input" class="search-input" type="text" placeholder="Landing, route or pier" value="${escapeHtml(state.searchQuery)}" autocomplete="off" />
          <span class="kbd">/</span>
        </div>

        ${state.searchQuery.trim() ? `
          <div class="search-results">
            ${searchMatches.length ? searchMatches.map((m) => `
              <button class="search-result-item" data-sr-type="${m.kind}" data-sr-id="${m.id}">
                ${m.kind === "route" ? bulletHtml(ROUTE_BY_ID[m.id], "sm") : `<span class="pier-anchor-dot" style="margin:0"></span>`}
                <div class="search-result-meta">
                  <span class="search-result-title">${escapeHtml(m.title)}</span>
                  <span class="search-result-sub">${escapeHtml(m.sub)}</span>
                </div>
              </button>
            `).join("") : `<div style="padding:8px 4px;font-size:12px;color:var(--text-muted)">No matching landings or routes.</div>`}
          </div>
        ` : `
          ${(savedChips || recentChips) ? `
            <div class="chips-section">
              <div class="chips-header"><span>Saved & recent</span></div>
              <div class="chips-row">${savedChips}${recentChips}</div>
            </div>
          ` : ""}

          <div class="status-line">
            <span class="dot ${ferryCount > 0 ? "live" : "amber"}"></span>
            <span>${ferryCount} ${ferryCount === 1 ? "ferry" : "ferries"} running now${busCount ? ` · ${busCount} ${busCount === 1 ? "shuttle" : "shuttles"}` : ""}</span>
          </div>

          ${ferryCount === 0 ? `
            <button id="btn-preview-peak" class="preview-peak-btn" type="button">
              Preview 8:00 AM weekday rush →
            </button>
          ` : ""}

          <button class="menu-row" id="row-routes" type="button">
            <div class="menu-row-left">
              <span class="menu-row-title">Routes · ${DATA.routes.length}</span>
              <div class="menu-bullets">
                ${nycFerryRoutes.map((r) => bulletHtml(r, "sm")).join("")}
                ${njRegRoutes.map((r) => bulletHtml(r, "sm")).join("")}
                <span class="menu-more">+${nywwCount} NJ</span>
              </div>
            </div>
            <span class="chevron">›</span>
          </button>

          <button class="menu-row" id="row-directions" type="button">
            <div class="menu-row-left">
              <span class="menu-row-title">Directions</span>
              <span style="font-size:11.5px;color:var(--text-secondary)">Plan a harbor crossing or transfer</span>
            </div>
            <span class="chevron">›</span>
          </button>

          <button class="menu-row" id="row-alerts" type="button">
            <div class="menu-row-left">
              <span class="menu-row-title"><span class="dot amber"></span>${SERVICE_ALERTS.length} harbor notices</span>
              <div class="menu-bullets">
                ${bulletHtml(ROUTE_BY_ID["ER"], "sm")}
                ${bulletHtml(ROUTE_BY_ID["RS"], "sm")}
                ${bulletHtml(ROUTE_BY_ID["SB"], "sm")}
              </div>
            </div>
            <span class="chevron">›</span>
          </button>

          <div class="card-footer-links">
            <button class="link-btn" id="btn-about" type="button">About ferrywaze</button>
            <span style="font-size:10.5px;color:var(--text-muted)">${clk.isWeekend ? "Weekend" : "Weekday"} GTFS</span>
          </div>
        `}
      `;

      const si = document.getElementById("search-input");
      if (si) {
        si.addEventListener("input", (e) => {
          state.searchQuery = e.target.value;
          const pos = si.selectionStart;
          renderCard();
          const next = document.getElementById("search-input");
          if (next) {
            next.focus();
            next.setSelectionRange(pos, pos);
          }
        });
      }
      el.querySelectorAll("[data-stop]").forEach((b) =>
        b.addEventListener("click", () => openLanding(b.dataset.stop, true))
      );
      el.querySelectorAll("[data-sr-type]").forEach((b) =>
        b.addEventListener("click", () => {
          state.searchQuery = "";
          if (b.dataset.srType === "route") openRouteDetail(b.dataset.srId, true);
          else openLanding(b.dataset.srId, true);
        })
      );
      const peakBtn = document.getElementById("btn-preview-peak");
      if (peakBtn) {
        peakBtn.addEventListener("click", () => {
          state.previewSec = 8 * 3600;
          state.previewWeekend = false;
          tick();
        });
      }
      document.getElementById("row-routes")?.addEventListener("click", () => {
        pushView("routes");
        renderCard();
      });
      document.getElementById("row-directions")?.addEventListener("click", () => {
        openDirections();
      });
      document.getElementById("row-alerts")?.addEventListener("click", () => {
        pushView("alerts");
        renderCard();
      });
      document.getElementById("btn-about")?.addEventListener("click", () => {
        pushView("about");
        renderCard();
      });
      return;
    }

    if (state.view === "routes") {
      const renderGroup = (list) => `
        <div class="routes-grid">
          ${list.map((r) => {
            const cnt = state.vessels.filter((v) => v.routeId === r.id).length;
            const hasAlert = SERVICE_ALERTS.some((a) => a.routes.includes(r.id));
            return `
              <button class="route-tile" data-route="${r.id}">
                ${bulletHtml(r, "lg" + (hasAlert ? " has-alert" : ""))}
                <div class="route-tile-meta">
                  <span class="route-tile-name">${escapeHtml(r.longName)}</span>
                  <span class="route-tile-count">${cnt} active</span>
                </div>
              </button>
            `;
          }).join("")}
        </div>`;

      const nycF = DATA.routes.filter((r) => r.operator === "nycferry" && r.type === "ferry");
      const nyww = DATA.routes.filter((r) => r.operator === "nyww");
      const njReg = DATA.routes.filter((r) => r.operator === "njregional");
      const buses = DATA.routes.filter((r) => r.type === "bus");

      el.innerHTML = `
        <div class="view-header">
          <button class="back-btn" id="btn-back" aria-label="Back">‹</button>
          <div class="view-title-group">
            <h2 class="view-title">Routes</h2>
            <div class="view-subtitle">NYC Ferry · NY Waterway · NJ Regional</div>
          </div>
        </div>
        <div class="section-label"><span>NYC Ferry</span><span>${state.vessels.filter((v) => v.operator === "nycferry" && v.type === "ferry").length} live</span></div>
        ${renderGroup(nycF)}
        <div class="section-label"><span>NY Waterway · NYC ↔ NJ</span><span>${state.vessels.filter((v) => v.operator === "nyww").length} live</span></div>
        ${renderGroup(nyww)}
        <div class="section-label"><span>Regional & Statue · NYC ↔ NJ</span><span>${state.vessels.filter((v) => v.operator === "njregional").length} live</span></div>
        ${renderGroup(njReg)}
        <div class="section-label"><span>Free shuttle buses</span></div>
        ${renderGroup(buses)}
      `;
      document.getElementById("btn-back").addEventListener("click", goBack);
      el.querySelectorAll("[data-route]").forEach((b) =>
        b.addEventListener("click", () => openRouteDetail(b.dataset.route, true))
      );
      return;
    }

    if (state.view === "routeDetail") {
      const route = ROUTE_BY_ID[state.selectedRouteId];
      if (!route) return goBack();
      const active = state.vessels.filter((v) => v.routeId === route.id);
      const stopsList = getStopsForRoute(route.id, clk.isWeekend);
      const alerts = SERVICE_ALERTS.filter((a) => a.routes.includes(route.id));

      el.innerHTML = `
        <div class="view-header">
          <button class="back-btn" id="btn-back" aria-label="Back">‹</button>
          <div class="view-title-group">
            <div style="display:flex;align-items:center;gap:8px">
              ${bulletHtml(route, "lg")}
              <h2 class="view-title">${escapeHtml(route.longName)}</h2>
            </div>
            <div class="view-subtitle">${escapeHtml(route.desc)}</div>
          </div>
          <button class="icon-btn" id="btn-frame-route" title="Frame whole route">⛶</button>
        </div>

        <div class="status-line" style="padding-top:2px">
          <span class="dot ${active.length ? "live" : "amber"}"></span>
          <span>${active.length} ${route.type === "ferry" ? (active.length === 1 ? "ferry" : "ferries") : "shuttles"} running now</span>
        </div>

        ${alerts.length ? `
          <div class="section-label"><span>Notices</span></div>
          ${alerts.map((a) => `<div class="alert-item" style="border-top:none;padding:2px 0 6px"><div class="alert-body">${escapeHtml(a.summary)}</div></div>`).join("")}
        ` : ""}

        <div class="section-label"><span>Landings</span><span>${stopsList.length} stops</span></div>
        <div class="timeline" style="--rail-color:${route.color}">
          ${stopsList.map((s) => {
            const xfers = s.routes.filter((rid) => rid !== route.id && ROUTE_BY_ID[rid]);
            return `
              <button class="tl-row" data-stop="${s.id}">
                <div class="tl-rail"><div class="tl-line"></div><div class="tl-dot"></div></div>
                <div class="tl-body">
                  <span class="tl-name">${escapeHtml(window.shortenPierName(s.name))}</span>
                  <div class="tl-right">
                    ${xfers.map((rid) => bulletHtml(ROUTE_BY_ID[rid], "sm")).join("")}
                  </div>
                </div>
              </button>
            `;
          }).join("")}
        </div>
      `;
      document.getElementById("btn-back").addEventListener("click", goBack);
      document.getElementById("btn-frame-route").addEventListener("click", () => harborMap.flyToRoute(route.id));
      el.querySelectorAll("[data-stop]").forEach((b) =>
        b.addEventListener("click", () => openLanding(b.dataset.stop, true))
      );
      return;
    }

    if (state.view === "landing") {
      const stop = DATA.stops[state.selectedStopId];
      if (!stop) return goBack();
      const isSaved = state.savedStops.includes(stop.id);
      const deps = getUpcomingDepartures(stop.id, clk.sec, clk.isWeekend, 12);

      // Group departures by route + direction
      const groups = new Map();
      for (const d of deps) {
        const key = `${d.route.id}:${d.dir}`;
        if (!groups.has(key)) groups.set(key, { route: d.route, dir: d.dir, headsign: d.headsign, items: [] });
        groups.get(key).items.push(d);
      }

      el.innerHTML = `
        <div class="view-header">
          <button class="back-btn" id="btn-back" aria-label="Back">‹</button>
          <div class="view-title-group">
            <h2 class="view-title">${escapeHtml(window.shortenPierName(stop.name))}${stop.accessible ? `<span class="ada-badge" title="Step-free ADA landing">♿</span>` : ""}</h2>
            <div style="display:flex;gap:3px;flex-wrap:wrap;margin-top:5px">
              ${stop.routes.map((rid) => `<button data-route="${rid}">${bulletHtml(ROUTE_BY_ID[rid], "sm")}</button>`).join("")}
            </div>
          </div>
          <button class="icon-btn ${isSaved ? "saved" : ""}" id="btn-save-stop" title="${isSaved ? "Remove saved pier" : "Save pier"}">${isSaved ? "★" : "☆"}</button>
        </div>

        <div class="action-row">
          <button class="btn-solid" id="btn-dir-from" type="button">▲ Directions</button>
          <button class="btn-soft" id="btn-report-stop" type="button">⚑ Report</button>
        </div>

        <div class="section-label">
          <span>Departures</span>
          <span class="live-tag">${clk.isLive ? "schedule live" : "preview"}</span>
        </div>

        ${groups.size ? [...groups.values()].map((g) => `
          <div class="arrival-group">
            <div class="arrival-group-head">
              <span>${g.dir === 0 ? "↑" : "↓"}</span>
              ${bulletHtml(g.route, "sm")}
              <span>to ${escapeHtml(window.shortenPierName(g.headsign))}</span>
            </div>
            ${g.items.slice(0, 3).map((d) => `
              <button class="arrival-row" data-trip="${d.tripId}" data-active="${d.isActive ? "1" : "0"}">
                <div class="arrival-row-left">
                  ${bulletHtml(d.route, "sm")}
                  <span class="arrival-dest">${escapeHtml(window.shortenPierName(d.headsign))}</span>
                </div>
                <span class="arrival-time ${d.diffSec <= 45 ? "now" : ""}">${formatEta(d.diffSec)}</span>
              </button>
            `).join("")}
          </div>
        `).join("") : `
          <div style="font-size:12px;color:var(--text-muted);padding:8px 2px">
            No more scheduled sailings from this landing today.
          </div>
          <button class="preview-peak-btn" id="btn-preview-peak-2" type="button" style="margin-top:6px">
            Preview 8:00 AM weekday rush →
          </button>
        `}
      `;

      document.getElementById("btn-back").addEventListener("click", goBack);
      document.getElementById("btn-save-stop").addEventListener("click", () => {
        if (isSaved) state.savedStops = state.savedStops.filter((x) => x !== stop.id);
        else state.savedStops = [stop.id, ...state.savedStops];
        localStorage.setItem("ferrywaze_saved", JSON.stringify(state.savedStops));
        showToast(isSaved ? "Removed from saved piers" : `Saved ${window.shortenPierName(stop.name)}`);
        renderCard();
      });
      document.getElementById("btn-dir-from").addEventListener("click", () => openDirections(stop.id, state.dirTo === stop.id ? "87" : state.dirTo));
      document.getElementById("btn-report-stop").addEventListener("click", () => openReport({
        type: "stop",
        id: stop.id,
        name: window.shortenPierName(stop.name),
        lon: stop.lon,
        lat: stop.lat
      }));
      document.getElementById("btn-preview-peak-2")?.addEventListener("click", () => {
        state.previewSec = 8 * 3600;
        state.previewWeekend = false;
        tick();
      });
      el.querySelectorAll("[data-route]").forEach((b) =>
        b.addEventListener("click", () => openRouteDetail(b.dataset.route, true))
      );
      el.querySelectorAll("[data-trip]").forEach((b) =>
        b.addEventListener("click", () => {
          if (b.dataset.active === "1") {
            openVessel(b.dataset.trip, true);
          } else {
            showToast("That sailing hasn't departed yet — showing upcoming vessels.");
          }
        })
      );
      return;
    }

    if (state.view === "vessel") {
      const v = state.vessels.find((x) => x.id === state.selectedVehicleId);
      if (!v) {
        return goBack();
      }
      const isFollowing = state.followVehicleId === v.id;
      const upcoming = v.stops.slice(v.nextIdx);
      const shown = state.expandTailStops ? upcoming : upcoming.slice(0, 5);
      const remainingCount = upcoming.length - shown.length;

      el.innerHTML = `
        <div class="view-header">
          <button class="back-btn" id="btn-back" aria-label="Back">‹</button>
          <div class="view-title-group">
            <div style="display:flex;align-items:center;gap:7px">
              ${bulletHtml(ROUTE_BY_ID[v.routeId], "sm")}
              <h2 class="view-title" style="font-size:15px">to ${escapeHtml(v.headsign)}</h2>
            </div>
            <div class="view-subtitle">Run #${escapeHtml(v.run || v.id)} · ${escapeHtml(v.routeName)}</div>
          </div>
          <button class="icon-btn" id="btn-report-vessel" title="Report condition">⚑</button>
        </div>

        <div id="vessel-preview-box" class="vessel-preview-box" aria-label="Interactive 3D ferry model">
          <span class="preview-badge">${escapeHtml(v.operatorName || "NYC Ferry")}</span>
          <span class="preview-hint">Drag to spin</span>
        </div>

        <div class="status-line" style="padding:2px 0">
          <span class="dot ${v.docked ? "live" : "blue"}"></span>
          <span style="font-size:12.5px">${v.docked ? `Docked at ${escapeHtml(window.shortenPierName(v.nextStop.name))}` : `Underway · ${escapeHtml(v.badgeText)}`}</span>
        </div>

        <div class="leg-progress">
          <div class="leg-track">
            <div class="leg-fill" style="width:${Math.round(v.legPct * 100)}%;background:${v.color}"></div>
          </div>
          <div class="leg-ends">
            <span>${escapeHtml(window.shortenPierName(v.prevStop.name))}</span>
            <span>${escapeHtml(window.shortenPierName(v.nextStop.name))}</span>
          </div>
        </div>

        <div class="action-row">
          <button class="${isFollowing ? "btn-solid" : "btn-soft"}" id="btn-toggle-follow" type="button">
            ${isFollowing ? "✦ Stop following" : "✦ Follow ferry"}
          </button>
          <button class="btn-soft" id="btn-whole-route" type="button">•—• Whole route</button>
        </div>

        <div class="section-label"><span>Next landings</span></div>
        <div class="timeline" style="--rail-color:${v.color}">
          ${shown.map(([sid, arr], i) => {
            const st = DATA.stops[sid];
            const diff = arr - clk.sec;
            return `
              <button class="tl-row" data-stop="${sid}">
                <div class="tl-rail"><div class="tl-line"></div><div class="tl-dot ${i === 0 ? "solid" : ""}"></div></div>
                <div class="tl-body">
                  <span class="tl-name ${i === 0 ? "bold" : ""}">${escapeHtml(window.shortenPierName(st.name))}</span>
                  <span class="tl-eta ${diff <= 45 ? "now" : ""}">${formatEta(diff)}</span>
                </div>
              </button>
            `;
          }).join("")}
        </div>
        ${remainingCount > 0 ? `
          <button class="link-btn" id="btn-expand-stops" style="margin:4px 0 2px 26px;font-weight:600">
            ${remainingCount} more ${remainingCount === 1 ? "landing" : "landings"} to ${escapeHtml(v.headsign)} ▾
          </button>
        ` : ""}
        <div class="disclaimer">
          Positions interpolated along official NYC/NJ harbor GTFS water channels.
        </div>
      `;

      // Mount (or seamlessly reuse) the interactive 3D ferry showcase model
      const previewBox = document.getElementById("vessel-preview-box");
      if (previewBox && window.VesselPreview3D) {
        if (!activePreview || activePreview.vehicleId !== v.id) {
          clearVesselPreview();
          activePreview = new window.VesselPreview3D(v, state.polarMode);
        }
        previewBox.insertBefore(activePreview.el, previewBox.firstChild);
      }

      document.getElementById("btn-back").addEventListener("click", goBack);
      document.getElementById("btn-toggle-follow").addEventListener("click", () => {
        if (isFollowing) stopFollowing();
        else {
          state.followVehicleId = v.id;
          harborMap.setFollowVehicle(v.id);
          renderFollowHud();
          renderCard();
        }
      });
      document.getElementById("btn-whole-route").addEventListener("click", () => openRouteDetail(v.routeId, true));
      document.getElementById("btn-report-vessel").addEventListener("click", () => openReport({
        type: "vessel",
        id: v.id,
        name: `${v.routeShort} to ${v.headsign}`,
        lon: v.lon,
        lat: v.lat
      }));
      document.getElementById("btn-expand-stops")?.addEventListener("click", () => {
        state.expandTailStops = true;
        renderCard();
      });
      el.querySelectorAll("[data-stop]").forEach((b) =>
        b.addEventListener("click", () => openLanding(b.dataset.stop, true))
      );
      return;
    }

    if (state.view === "directions") {
      const optsHtml = FERRY_STOPS.map(
        (s) => `<option value="${s.id}">${escapeHtml(window.shortenPierName(s.name))}</option>`
      ).join("");
      el.innerHTML = `
        <div class="view-header">
          <button class="back-btn" id="btn-back" aria-label="Back">‹</button>
          <div class="view-title-group">
            <h2 class="view-title">Directions</h2>
            <div class="view-subtitle">Fastest harbor sailings & transfers</div>
          </div>
        </div>

        <div class="dir-box">
          <div class="dir-inputs">
            <div class="dir-field"><span class="dir-dot"></span><select id="dir-from">${optsHtml}</select></div>
            <div class="dir-field"><span class="dir-dot dest"></span><select id="dir-to">${optsHtml}</select></div>
          </div>
          <button class="icon-btn" id="btn-swap" title="Swap origin and destination">⇅</button>
        </div>

        ${state.dirOptions.length ? state.dirOptions.map((o, idx) => `
          <div class="trip-card ${state.activeDirIdx === idx ? "active" : ""}">
            <div class="trip-card-top">
              <span class="trip-dur">${Math.max(1, Math.round(o.durationSec / 60))} min</span>
              <span class="trip-times">${formatSecClock(o.dep)} → ${formatSecClock(o.arr)}</span>
            </div>
            <div class="trip-legs">
              ${o.legs.map((l, li) => `
                ${li > 0 ? `<span>→ transfer at ${escapeHtml(window.shortenPierName(DATA.stops[l.fromId].name))} →</span>` : ""}
                ${bulletHtml(l.route, "sm")}
                <span>${l.stopsCount} ${l.stopsCount === 1 ? "stop" : "stops"}</span>
              `).join("")}
            </div>
            <button class="btn-solid" style="width:100%" data-go-idx="${idx}">${state.activeDirIdx === idx ? "✓ Showing on map" : "▲ Show route on map"}</button>
          </div>
        `).join("") : `
          <div class="disclaimer" style="padding:8px 2px">
            No remaining sailings found for this pair at ${formatSecClock(clk.sec)}. Try swapping stops or previewing 8:00 AM rush.
          </div>
        `}
      `;
      document.getElementById("dir-from").value = state.dirFrom;
      document.getElementById("dir-to").value = state.dirTo;
      document.getElementById("btn-back").addEventListener("click", goBack);
      document.getElementById("dir-from").addEventListener("change", (e) => {
        state.dirFrom = e.target.value;
        runDirectionsSearch();
        renderCard();
      });
      document.getElementById("dir-to").addEventListener("change", (e) => {
        state.dirTo = e.target.value;
        runDirectionsSearch();
        renderCard();
      });
      document.getElementById("btn-swap").addEventListener("click", () => {
        [state.dirFrom, state.dirTo] = [state.dirTo, state.dirFrom];
        runDirectionsSearch();
        renderCard();
      });
      el.querySelectorAll("[data-go-idx]").forEach((b) =>
        b.addEventListener("click", () => {
          const idx = parseInt(b.dataset.goIdx, 10);
          const opt = state.dirOptions[idx];
          if (!opt) return;
          state.activeDirIdx = idx;
          const allCoords = opt.legs.flatMap((l) => l.coords);
          harborMap.setDirectionsPath(allCoords);
          showToast(`Showing ${Math.round(opt.durationSec / 60)} min route`);
          renderCard();
        })
      );
      return;
    }

    if (state.view === "alerts") {
      el.innerHTML = `
        <div class="view-header">
          <button class="back-btn" id="btn-back" aria-label="Back">‹</button>
          <div class="view-title-group">
            <h2 class="view-title">Harbor notices</h2>
            <div class="view-subtitle">From NYC Ferry service notes</div>
          </div>
        </div>
        ${SERVICE_ALERTS.map((a) => `
          <div class="alert-item">
            <div class="alert-head">
              <span class="dot amber"></span>
              ${a.routes.map((rid) => bulletHtml(ROUTE_BY_ID[rid], "sm")).join("")}
              <span>${escapeHtml(a.kind)}</span>
            </div>
            <div class="alert-body">${escapeHtml(a.summary)}</div>
          </div>
        `).join("")}
      `;
      document.getElementById("btn-back").addEventListener("click", goBack);
      return;
    }

    if (state.view === "report") {
      const tgt = state.reportTarget;
      el.innerHTML = `
        <div class="view-header">
          <button class="back-btn" id="btn-back" aria-label="Back">‹</button>
          <div class="view-title-group">
            <h2 class="view-title">Report</h2>
            <div class="view-subtitle">${tgt ? escapeHtml(tgt.name) : "Harbor condition"}</div>
          </div>
        </div>
        <div class="section-label"><span>Safety</span></div>
        <div class="report-grid">
          ${REPORT_SAFETY.map((i) => `<button class="report-tile safety" data-rep-g="safety" data-rep-id="${i.id}"><span>${i.emoji}</span><span>${i.label}</span></button>`).join("")}
        </div>
        <div class="section-label"><span>On the boat</span></div>
        <div class="report-grid">
          ${REPORT_COMFORT.map((i) => `<button class="report-tile comfort" data-rep-g="comfort" data-rep-id="${i.id}"><span>${i.emoji}</span><span>${i.label}</span></button>`).join("")}
        </div>
        <div class="disclaimer">Reports stay on this device and expire after 20 minutes.</div>
      `;
      document.getElementById("btn-back").addEventListener("click", goBack);
      el.querySelectorAll("[data-rep-id]").forEach((b) =>
        b.addEventListener("click", () => {
          const pool = b.dataset.repG === "safety" ? REPORT_SAFETY : REPORT_COMFORT;
          const item = pool.find((x) => x.id === b.dataset.repId);
          if (item) submitReport(item, b.dataset.repG);
        })
      );
      return;
    }

    if (state.view === "about") {
      el.innerHTML = `
        <div class="view-header">
          <button class="back-btn" id="btn-back" aria-label="Back">‹</button>
          <div class="view-title-group">
            <h2 class="view-title">About ferrywaze</h2>
            <div class="view-subtitle">Harbor travel made better.</div>
          </div>
        </div>
        <p class="about-copy">
          Interactive 3D map of the entire NYC & NJ harbor ferry network inspired by subwaze.io. Includes official GTFS schedules & water paths for <strong>NYC Ferry</strong> and <strong>NY Waterway</strong> (all cross-Hudson NJ routes), plus <strong>Liberty Landing Ferry</strong>, <strong>Seastreak</strong> (Highlands / Atlantic Highlands), and <strong>Statue City Cruises</strong>.
        </p>
        <p class="about-copy">
          Tap any moving catamaran to drop into 3D ride-along follow mode, or click the clock in the bottom bar to scrub through the harbor day.
        </p>
        <div class="section-label"><span>Keys</span></div>
        <div class="keys-table">
          <div class="keys-row"><span class="keys-combo"><span class="kbd">N</span></span><span>Near me</span></div>
          <div class="keys-row"><span class="keys-combo"><span class="kbd">F</span></span><span>Follow selected ferry</span></div>
          <div class="keys-row"><span class="keys-combo"><span class="kbd">/</span></span><span>Search landings or routes</span></div>
          <div class="keys-row"><span class="keys-combo"><span class="kbd">Esc</span></span><span>Back / stop following</span></div>
          <div class="keys-row"><span class="keys-combo"><span class="kbd">W</span><span class="kbd">A</span><span class="kbd">S</span><span class="kbd">D</span></span><span>Pan map (or arrows)</span></div>
          <div class="keys-row"><span class="keys-combo"><span class="kbd">Q</span><span class="kbd">E</span></span><span>Rotate camera</span></div>
          <div class="keys-row"><span class="keys-combo"><span class="kbd">+</span><span class="kbd">−</span></span><span>Zoom</span></div>
          <div class="keys-row"><span class="keys-combo"><span class="kbd">?</span></span><span>About ferrywaze</span></div>
        </div>
        <div class="disclaimer">
          Data: NYC Ferry / NY Waterway (Connexionz GTFS), Liberty Landing, Seastreak, Statue City Cruises, © OpenStreetMap contributors, CARTO.
        </div>
      `;
      document.getElementById("btn-back").addEventListener("click", goBack);
    }
  }

  function renderFollowHud() {
    const hud = document.getElementById("follow-hud");
    if (!state.followVehicleId) {
      hud.classList.add("hidden");
      return;
    }
    const v = state.vessels.find((x) => x.id === state.followVehicleId);
    if (!v) {
      hud.classList.add("hidden");
      return;
    }
    hud.classList.remove("hidden");
    hud.innerHTML = `
      <div class="follow-hud-top">
        <div class="follow-hud-title">
          ${bulletHtml(ROUTE_BY_ID[v.routeId], "sm")}
          <span class="follow-hud-dest">to ${escapeHtml(v.headsign)}</span>
        </div>
        <button class="follow-stop-btn" id="hud-stop-btn" type="button">Stop</button>
      </div>
      <div class="follow-hud-next">${v.docked ? `At ${escapeHtml(window.shortenPierName(v.nextStop.name))}` : `Next ${escapeHtml(window.shortenPierName(v.nextStop.name))} · ${v.distMi.toFixed(1)} mi`}</div>
      <div class="leg-progress" style="margin:6px 0 0">
        <div class="leg-track">
          <div class="leg-fill" style="width:${Math.round(v.legPct * 100)}%;background:${v.color}"></div>
        </div>
        <div class="leg-ends">
          <span>${escapeHtml(window.shortenPierName(v.prevStop.name))}</span>
          <span>${escapeHtml(window.shortenPierName(v.nextStop.name))}</span>
        </div>
      </div>
    `;
    document.getElementById("hud-stop-btn").addEventListener("click", () => stopFollowing());
  }

  function renderLayersPopover() {
    const pop = document.getElementById("layers-popover");
    const nycCnt = state.vessels.filter((v) => v.operator === "nycferry" && v.type === "ferry").length;
    const nywwCnt = state.vessels.filter((v) => v.operator === "nyww").length;
    const njRegCnt = state.vessels.filter((v) => v.operator === "njregional").length;
    const busCnt = state.vessels.filter((v) => v.type === "bus").length;
    const rows = [
      { key: "nycferry", name: "NYC Ferry", count: `${nycCnt} running now` },
      { key: "nyww", name: "NY Waterway (NJ ↔ NYC)", count: `${nywwCnt} running now` },
      { key: "njregional", name: "Liberty Landing, Seastreak, Statue", count: `${njRegCnt} running now` },
      { key: "buses", name: "Rockaway shuttles", count: `${busCnt} running now` },
      { key: "piers", name: "Landings & piers", count: `${FERRY_STOPS.length} piers` },
      { key: "landmarks", name: "Bridges & harbor labels", count: "Zoomed-in view" }
    ];
    pop.innerHTML = `
      <div class="popover-title"><span>On the map</span></div>
      ${rows.map((r) => `
        <div class="layer-row">
          <button class="layer-name-btn" data-solo="${r.key}">
            <span class="layer-name">${r.name}</span>
            <span class="layer-count">${r.count}</span>
          </button>
          <button class="toggle ${state.layers[r.key] ? "on" : ""}" data-toggle="${r.key}" aria-label="Toggle ${r.name}"></button>
        </div>
      `).join("")}
      <div class="popover-hint">Tap a name to see only that.</div>
    `;
    pop.querySelectorAll("[data-toggle]").forEach((b) =>
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        const k = b.dataset.toggle;
        state.layers[k] = !state.layers[k];
        harborMap.setLayers(state.layers);
        renderLayersPopover();
      })
    );
    pop.querySelectorAll("[data-solo]").forEach((b) =>
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        const k = b.dataset.solo;
        state.layers = { nycferry: false, nyww: false, njregional: false, buses: false, piers: true, landmarks: true };
        state.layers[k] = true;
        harborMap.setLayers(state.layers);
        renderLayersPopover();
      })
    );
  }

  function renderTimePopover() {
    const pop = document.getElementById("time-popover");
    const clk = getActiveClock();
    const curMin = Math.floor(clk.sec / 60);
    const presets = [
      { label: "Live now", sec: null, wk: null },
      { label: "8:00 AM Peak", sec: 8 * 3600, wk: false },
      { label: "12:30 PM Mid", sec: 12 * 3600 + 1800, wk: false },
      { label: "5:30 PM Peak", sec: 17 * 3600 + 1800, wk: false }
    ];
    pop.innerHTML = `
      <div class="popover-title"><span>Harbor time</span></div>
      <div class="time-presets">
        ${presets.map((p) => {
          const isAct = (p.sec === null && state.previewSec === null) || (p.sec !== null && Math.abs((state.previewSec ?? -99) - p.sec) < 60);
          return `<button class="preset-btn ${isAct ? "active" : ""}" data-psec="${p.sec === null ? "live" : p.sec}" data-pwk="${p.wk === null ? "" : p.wk}">${p.label}</button>`;
        }).join("")}
      </div>
      <input id="time-slider" class="time-slider" type="range" min="360" max="1320" step="1" value="${Math.max(360, Math.min(1320, curMin))}" />
      <div class="time-readout">${formatSecClock(clk.sec)} ${clk.isLive ? "· Live" : "· Preview"}</div>
    `;
    pop.querySelectorAll("[data-psec]").forEach((b) =>
      b.addEventListener("click", () => {
        if (b.dataset.psec === "live") {
          state.previewSec = null;
          state.previewWeekend = null;
        } else {
          state.previewSec = parseInt(b.dataset.psec, 10);
          state.previewWeekend = b.dataset.pwk === "true";
        }
        tick();
        renderTimePopover();
      })
    );
    document.getElementById("time-slider").addEventListener("input", (e) => {
      state.previewSec = parseInt(e.target.value, 10) * 60;
      tick();
      pop.querySelector(".time-readout").textContent = `${formatSecClock(state.previewSec)} · Preview`;
    });
  }

  function closePopovers() {
    state.layersOpen = false;
    state.timeOpen = false;
    document.getElementById("layers-popover").classList.add("hidden");
    document.getElementById("time-popover").classList.add("hidden");
    document.getElementById("btn-layers").setAttribute("aria-expanded", "false");
  }

  function getSearchResults(q) {
    const query = q.trim().toLowerCase();
    const res = [];
    for (const r of DATA.routes) {
      if (r.longName.toLowerCase().includes(query) || r.shortName.toLowerCase().includes(query) || r.desc.toLowerCase().includes(query)) {
        res.push({ kind: "route", id: r.id, title: r.longName, sub: r.desc });
      }
    }
    for (const s of FERRY_STOPS) {
      if (s.name.toLowerCase().includes(query)) {
        res.push({ kind: "stop", id: s.id, title: window.shortenPierName(s.name), sub: s.routes.join(" · ") });
      }
    }
    return res.slice(0, 8);
  }

  function getStopsForRoute(routeId, isWeekend) {
    const trips = getTrips(isWeekend).filter((t) => t.r === routeId);
    const fallback = DATA.schedules.weekday.filter((t) => t.r === routeId);
    const pool = trips.length ? trips : fallback;
    let longest = [];
    for (const t of pool) {
      if (t.s.length > longest.length) longest = t.s;
    }
    return longest.map(([sid]) => DATA.stops[sid]).filter(Boolean);
  }

  // ===== URL Hash Persistence (throttled so 60fps follow mode never spams replaceState) =====
  let lastHashWriteMs = 0;
  function writeHashState() {
    const now = performance.now();
    if (now - lastHashWriteMs < 600) return;
    lastHashWriteMs = now;
    const cam = harborMap.getCameraState();
    const parts = [`c=${cam.lat},${cam.lng},${cam.z},${cam.b},${cam.p}`];
    if (state.selectedRouteId) parts.push(`r=${state.selectedRouteId}`);
    if (state.selectedStopId) parts.push(`p=${state.selectedStopId}`);
    if (state.followVehicleId) parts.push(`f=${state.followVehicleId}`);
    history.replaceState(null, "", "#" + parts.join("&"));
  }

  function readHashState() {
    if (!location.hash || location.hash.length < 2) return;
    const params = new URLSearchParams(location.hash.slice(1));
    const c = params.get("c");
    if (c) {
      const nums = c.split(",").map(Number);
      if (nums.length >= 3 && nums.every((n) => !Number.isNaN(n))) {
        harborMap.applyCameraState({ lat: nums[0], lng: nums[1], z: nums[2], b: nums[3] || 0, p: nums[4] ?? 48 });
      }
    }
    if (params.get("r")) openRouteDetail(params.get("r"), false);
    else if (params.get("p")) openLanding(params.get("p"), false);
  }

  // ===== Smooth 60 FPS Animation Loop =====
  let lastFrameMs = performance.now();
  function animate(nowMs) {
    const dt = Math.min(0.1, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
    lastFrameMs = nowMs;

    if (state.previewSec !== null && !state.timeOpen) {
      state.previewSec += dt;
    }
    const clk = getActiveClock();
    state.vessels = computeActiveVehicles(clk.secFloat, clk.isWeekend);
    harborMap.setVehiclesFrame(state.vessels, dt);

    requestAnimationFrame(animate);
  }

  // ===== UI Tick Loop (every 1s for labels, counters & clocks) =====
  let lastCardRefreshSec = -999;
  function tick() {
    const clk = getActiveClock();

    // Expire old local reports
    const nowMs = Date.now();
    const kept = state.reports.filter((r) => r.expiresAt > nowMs);
    if (kept.length !== state.reports.length) {
      state.reports = kept;
      harborMap.setReports(kept);
    }

    // Update bottom bar clock
    document.getElementById("clock-text").textContent = clk.label;
    const dot = document.getElementById("feed-dot");
    dot.className = "dot " + (clk.isLive ? "live" : "amber");

    // Refresh Follow HUD live
    if (state.followVehicleId) renderFollowHud();

    // Refresh card data when time ticks cleanly (avoid clobbering active search focus)
    if (state.view !== "overview" || !state.searchQuery.trim()) {
      if (state.view === "vessel" || state.view === "landing" || Math.abs(clk.sec - lastCardRefreshSec) >= 15) {
        if (state.view !== "directions" && state.view !== "report" && state.view !== "about") {
          renderCard();
          lastCardRefreshSec = clk.sec;
        }
      }
    }
    if (state.layersOpen) renderLayersPopover();
  }

  // ===== Polar Express Mode (snowfall, midnight harbor, golden boats & bell chime) =====
  const snowCanvas = document.getElementById("snow-canvas");
  let snowRaf = null;
  let snowFlakes = [];

  function initSnowFlakes(w, h) {
    const count = Math.min(180, Math.max(85, Math.round((w * h) / 9500)));
    snowFlakes = Array.from({ length: count }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      r: 0.9 + Math.random() * 2.8,
      vy: 0.55 + Math.random() * 1.45,
      vx: (Math.random() - 0.5) * 0.45,
      phase: Math.random() * Math.PI * 2,
      gold: Math.random() < 0.08,
      alpha: 0.42 + Math.random() * 0.5
    }));
  }

  function startSnowfall() {
    snowCanvas.classList.remove("hidden");
    const resize = () => {
      snowCanvas.width = window.innerWidth;
      snowCanvas.height = window.innerHeight;
      if (!snowFlakes.length) initSnowFlakes(snowCanvas.width, snowCanvas.height);
    };
    resize();
    window.addEventListener("resize", resize);
    snowCanvas._resizeFn = resize;
    const ctx = snowCanvas.getContext("2d");

    const draw = (now) => {
      if (!state.polarMode) return;
      const w = snowCanvas.width;
      const h = snowCanvas.height;
      ctx.clearRect(0, 0, w, h);
      const t = now / 1000;
      for (const f of snowFlakes) {
        f.y += f.vy;
        f.x += f.vx + Math.sin(t * 0.9 + f.phase) * 0.35;
        if (f.y > h + 6) {
          f.y = -6;
          f.x = Math.random() * w;
        }
        if (f.x < -6) f.x = w + 6;
        if (f.x > w + 6) f.x = -6;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        if (f.gold) {
          const twinkle = 0.55 + 0.45 * Math.sin(t * 4.5 + f.phase);
          ctx.fillStyle = `rgba(255, 224, 118, ${f.alpha * twinkle})`;
        } else {
          ctx.fillStyle = `rgba(244, 249, 255, ${f.alpha})`;
        }
        ctx.fill();
      }
      snowRaf = requestAnimationFrame(draw);
    };
    snowRaf = requestAnimationFrame(draw);
  }

  function stopSnowfall() {
    if (snowRaf) cancelAnimationFrame(snowRaf);
    snowRaf = null;
    if (snowCanvas._resizeFn) {
      window.removeEventListener("resize", snowCanvas._resizeFn);
      snowCanvas._resizeFn = null;
    }
    snowCanvas.classList.add("hidden");
  }

  function playPolarBellChime() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const notes = [1318.5, 1568.0, 2093.0]; // Soft E6 - G6 - C7 sleigh-bell shimmer
      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(freq, ctx.currentTime + i * 0.085);
        gain.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.085);
        gain.gain.exponentialRampToValueAtTime(0.045, ctx.currentTime + i * 0.085 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.085 + 0.55);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + i * 0.085);
        osc.stop(ctx.currentTime + i * 0.085 + 0.6);
      });
    } catch (e) {}
  }

  function setPolarMode(enabled) {
    state.polarMode = Boolean(enabled);
    document.body.classList.toggle("polar-mode", state.polarMode);
    const btn = document.getElementById("btn-polar");
    btn.setAttribute("aria-pressed", String(state.polarMode));
    harborMap.setPolarMode(state.polarMode);
    if (activePreview) activePreview.setPolarMode(state.polarMode);
    if (state.polarMode) {
      startSnowfall();
      playPolarBellChime();
      showToast("All aboard! Polar Express mode on ❄");
    } else {
      stopSnowfall();
      showToast("Back to daylight harbor");
    }
  }

  // ===== Wire Bottom Bar & Global Controls =====
  document.getElementById("btn-polar").addEventListener("click", () => {
    setPolarMode(!state.polarMode);
  });

  document.getElementById("btn-layers").addEventListener("click", (e) => {
    e.stopPropagation();
    const next = !state.layersOpen;
    closePopovers();
    state.layersOpen = next;
    if (next) {
      renderLayersPopover();
      document.getElementById("layers-popover").classList.remove("hidden");
      e.currentTarget.setAttribute("aria-expanded", "true");
    }
  });

  document.getElementById("btn-clock").addEventListener("click", (e) => {
    e.stopPropagation();
    const next = !state.timeOpen;
    closePopovers();
    state.timeOpen = next;
    if (next) {
      renderTimePopover();
      document.getElementById("time-popover").classList.remove("hidden");
    }
  });

  document.getElementById("btn-compass").addEventListener("click", () => harborMap.faceNorth());
  document.getElementById("btn-zoom-in").addEventListener("click", () => harborMap.zoomBy(0.8));
  document.getElementById("btn-zoom-out").addEventListener("click", () => harborMap.zoomBy(-0.8));
  document.getElementById("btn-minimize-card").addEventListener("click", () => setCardMinimized(true));
  document.getElementById("card-mini-bar").addEventListener("click", () => setCardMinimized(false));
  document.getElementById("card-mini-bar").addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setCardMinimized(false);
    }
  });

  document.getElementById("brand-fab").addEventListener("click", () => {
    closePopovers();
    if (state.view === "about") goBack();
    else {
      pushView("about");
      renderCard();
    }
  });

  document.getElementById("btn-near-me").addEventListener("click", () => {
    if (!navigator.geolocation) {
      showToast("Geolocation unavailable — centering on Wall St / Pier 11.");
      return openLanding("87", true);
    }
    showToast("Finding nearest ferry landing…");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        harborMap.setUserLocation([longitude, latitude]);
        let best = FERRY_STOPS[0];
        let bestD = Infinity;
        for (const s of FERRY_STOPS) {
          const d = haversineMeters(longitude, latitude, s.lon, s.lat);
          if (d < bestD) { bestD = d; best = s; }
        }
        openLanding(best.id, true);
        showToast(`Nearest landing: ${window.shortenPierName(best.name)} (${(bestD / 1609.34).toFixed(1)} mi)`);
      },
      () => {
        showToast("Location blocked — centering on Wall St / Pier 11.");
        openLanding("87", true);
      },
      { timeout: 6000 }
    );
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".popover") && !e.target.closest("#bottom-bar")) {
      closePopovers();
    }
  });

  // Keyboard shortcuts matching subwaze.io
  document.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT" || e.target.tagName === "TEXTAREA") {
      if (e.key === "Escape") {
        e.target.blur();
        state.searchQuery = "";
        renderCard();
      }
      return;
    }
    const step = e.shiftKey ? 160 : 80;
    switch (e.key) {
      case "/":
        e.preventDefault();
        state.view = "overview";
        renderCard();
        document.getElementById("search-input")?.focus();
        break;
      case "Escape":
        goBack();
        break;
      case "f":
      case "F":
        if (state.selectedVehicleId) {
          if (state.followVehicleId === state.selectedVehicleId) stopFollowing();
          else {
            state.followVehicleId = state.selectedVehicleId;
            harborMap.setFollowVehicle(state.selectedVehicleId);
            renderFollowHud();
            renderCard();
          }
        }
        break;
      case "n":
      case "N":
        document.getElementById("btn-near-me").click();
        break;
      case "p":
      case "P":
        setPolarMode(!state.polarMode);
        break;
      case "?":
        pushView("about");
        renderCard();
        break;
      case "w":
      case "W":
      case "ArrowUp":
        harborMap.nudge(0, -step);
        break;
      case "s":
      case "S":
      case "ArrowDown":
        harborMap.nudge(0, step);
        break;
      case "a":
      case "A":
      case "ArrowLeft":
        harborMap.nudge(-step, 0);
        break;
      case "d":
      case "D":
      case "ArrowRight":
        harborMap.nudge(step, 0);
        break;
      case "q":
      case "Q":
        harborMap.nudge(0, 0, -14);
        break;
      case "e":
      case "E":
        harborMap.nudge(0, 0, 14);
        break;
      case "+":
      case "=":
        harborMap.nudge(0, 0, 0, 0.7);
        break;
      case "-":
      case "_":
        harborMap.nudge(0, 0, 0, -0.7);
        break;
    }
  });

  // Prevent clicks inside popovers from bubbling to document close handler
  document.getElementById("layers-popover").addEventListener("click", (e) => e.stopPropagation());
  document.getElementById("time-popover").addEventListener("click", (e) => e.stopPropagation());

  // Initial immediate schedule & clock render before tiles finish loading
  {
    const clk = getActiveClock();
    state.vessels = computeActiveVehicles(clk.sec, clk.isWeekend);
    document.getElementById("clock-text").textContent = clk.label;
    renderCard();
  }
})();
