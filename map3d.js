// 3D Harbor Map & Three.js Vessel Engine for ferrywaze
// Renders MapLibre GL JS (CARTO Positron restyled to subwaze's serene palette)
// with a custom Three.js WebGL layer for multi-deck 3D catamaran ferries,
// animated foam wakes, shuttle buses, and smooth ride-along chase camera.

(function () {
  const ANCHOR_LNG = -74.00614; // Pier 11 / Wall St
  const ANCHOR_LAT = 40.70316;

  const BRIDGES_AND_LANDMARKS = [
    { name: "Brooklyn Bridge", lon: -73.9969, lat: 40.7061 },
    { name: "Manhattan Bridge", lon: -73.9906, lat: 40.7075 },
    { name: "Williamsburg Bridge", lon: -73.9722, lat: 40.7135 },
    { name: "Queensboro Bridge", lon: -73.9547, lat: 40.7570 },
    { name: "Verrazzano-Narrows", lon: -74.0454, lat: 40.6066 },
    { name: "Statue of Liberty", lon: -74.0445, lat: 40.6892 },
    { name: "Ellis Island", lon: -74.0396, lat: 40.6995 }
  ];

  // Anchor piers cleanly away from the narrow Hudson & East River channels
  const LABEL_LEFT_PIERS = new Set([
    // NJ waterfront -> label west onto NJ
    "NW_2", "NW_5", "NW_9", "NW_10", "NW_11", "NW_12", "NW_13", "NW_17", "NW_20", "NW_30",
    "NJ_WARREN", "NJ_LLMARINA", "NJ_LSP", "NJ_ELLIS", "NJ_AHL", "NJ_HIGHLANDS", "NY_LIBERTY",
    // Manhattan East River side -> label west onto Manhattan
    "87", "17", "113", "114", "115", "65", "137"
  ]);
  const LABEL_RIGHT_PIERS = new Set([
    // Manhattan Hudson River side -> label east onto Manhattan
    "136", "138", "NY_BATTERY",
    // Brooklyn / Queens -> label east onto Brooklyn/Queens
    "4", "18", "19", "8", "20", "11", "24", "120", "90", "89", "118", "23", "112", "141", "88"
  ]);

  // Restyle CARTO Positron vector layers between calm daytime and Polar Express winter night
  function applySubwazePalette(map, isPolar = false) {
    const style = map.getStyle();
    if (!style || !style.layers) return;

    for (const layer of style.layers) {
      const id = layer.id.toLowerCase();
      try {
        if (layer.type === "background") {
          map.setPaintProperty(layer.id, "background-color", isPolar ? "#e8f1fa" : "#eae7e1");
        } else if (id.includes("water") && layer.type === "fill") {
          map.setPaintProperty(layer.id, "fill-color", isPolar ? "#0c2138" : "#89cff0");
        } else if (id.includes("waterway") && layer.type === "line") {
          map.setPaintProperty(layer.id, "line-color", isPolar ? "#0c2138" : "#89cff0");
        } else if ((id.includes("park") || id.includes("landcover") || id.includes("wood") || id.includes("grass")) && layer.type === "fill") {
          map.setPaintProperty(layer.id, "fill-color", isPolar ? "#f5faff" : "#a8ff8a");
          map.setPaintProperty(layer.id, "fill-opacity", isPolar ? 0.94 : 0.9);
        } else if (id.includes("building") && layer.type === "fill") {
          map.setPaintProperty(layer.id, "fill-color", isPolar ? "#28415e" : "#dcd9d2");
          map.setPaintProperty(layer.id, "fill-opacity", 0.88);
        } else if (id.includes("road") && layer.type === "line") {
          if (id.includes("motorway") || id.includes("trunk") || id.includes("primary")) {
            map.setPaintProperty(layer.id, "line-color", isPolar ? "#cfdfef" : "#f7f5f0");
          } else if (!id.includes("casing")) {
            map.setPaintProperty(layer.id, "line-color", isPolar ? "#dae7f5" : "#f2efe9");
          }
        } else if (layer.type === "symbol" && id.includes("place")) {
          if (id.includes("city") || id.includes("borough") || id.includes("state")) {
            map.setPaintProperty(layer.id, "text-color", isPolar ? "#eef6ff" : "#363b42");
            map.setPaintProperty(layer.id, "text-halo-color", isPolar ? "rgba(10,24,42,0.88)" : "rgba(255,255,255,0.85)");
          } else {
            map.setPaintProperty(layer.id, "text-color", isPolar ? "#c3d8ee" : "#5a616b");
            map.setPaintProperty(layer.id, "text-halo-color", isPolar ? "rgba(10,24,42,0.75)" : "rgba(255,255,255,0.8)");
          }
        }
      } catch (e) {
        // Skip unsupported paint properties quietly
      }
    }

    // Add (or restyle) extruded 3D buildings layer for true skyline feel
    const buildingColors = isPolar
      ? ["interpolate", ["linear"], ["coalesce", ["get", "render_height"], 14], 0, "#243d59", 45, "#2f4d6e", 120, "#3e6085", 250, "#6889ad"]
      : ["interpolate", ["linear"], ["coalesce", ["get", "render_height"], 14], 0, "#dedbd4", 45, "#d4d0c8", 120, "#cbc7be", 250, "#c0bbb2"];

    if (map.getLayer("ferrywaze-3d-buildings")) {
      try {
        map.setPaintProperty("ferrywaze-3d-buildings", "fill-extrusion-color", buildingColors);
      } catch (e) {}
    } else {
      const sources = Object.keys(style.sources || {});
      const vecSource = sources.find((s) => s.includes("carto") || s.includes("openmaptiles")) || sources[0];
      if (vecSource) {
        const firstLabel = style.layers.find((l) => l.type === "symbol")?.id;
        try {
          map.addLayer(
            {
              id: "ferrywaze-3d-buildings",
              source: vecSource,
              "source-layer": "building",
              type: "fill-extrusion",
              minzoom: 12.2,
              paint: {
                "fill-extrusion-color": buildingColors,
                "fill-extrusion-height": [
                  "interpolate",
                  ["linear"],
                  ["zoom"],
                  12.2, 0,
                  13.2, ["coalesce", ["get", "render_height"], 12]
                ],
                "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
                "fill-extrusion-opacity": 0.92,
                "fill-extrusion-vertical-gradient": true
              }
            },
            firstLabel
          );
        } catch (e) {
          // Graceful fallback if building source-layer differs
        }
      }
    }
  }

  // Smooth sharp polyline corners using adaptive quadratic-Bezier fillets
  // Keeps straight harbor runs crisp and anchors start/end piers cleanly.
  function roundShapeCoords(rawCoords, maxFilletMeters = 180) {
    if (!rawCoords || rawCoords.length < 3) return rawCoords || [];
    // Deduplicate consecutive identical points
    const pts = [rawCoords[0]];
    for (let i = 1; i < rawCoords.length; i++) {
      const prev = pts[pts.length - 1];
      if (Math.hypot(rawCoords[i][0] - prev[0], rawCoords[i][1] - prev[1]) > 1e-6) {
        pts.push(rawCoords[i]);
      }
    }
    if (pts.length < 3) return pts;

    const DEG = Math.PI / 180;
    const meterDist = (a, b) => {
      const cosLat = Math.cos(((a[1] + b[1]) * 0.5) * DEG);
      const dx = (b[0] - a[0]) * 111320 * cosLat;
      const dy = (b[1] - a[1]) * 111320;
      return Math.hypot(dx, dy);
    };

    const out = [pts[0]];
    for (let i = 1; i < pts.length - 1; i++) {
      const p0 = pts[i - 1];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const d1 = meterDist(p0, p1);
      const d2 = meterDist(p1, p2);
      if (d1 < 8 || d2 < 8) {
        out.push(p1);
        continue;
      }

      const cosLat = Math.cos(p1[1] * DEG);
      const v1x = (p0[0] - p1[0]) * cosLat;
      const v1y = p0[1] - p1[1];
      const v2x = (p2[0] - p1[0]) * cosLat;
      const v2y = p2[1] - p1[1];
      const m1 = Math.hypot(v1x, v1y) || 1e-9;
      const m2 = Math.hypot(v2x, v2y) || 1e-9;
      const dot = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (m1 * m2)));
      // Angle between incoming and outgoing directions (180° = straight, 90° = right angle)
      const angle = Math.acos(dot);
      if (angle > 2.95) {
        // Nearly straight (< ~11° bend)
        out.push(p1);
        continue;
      }

      const r = Math.min(d1 * 0.42, d2 * 0.42, maxFilletMeters);
      const t1 = r / d1;
      const t2 = r / d2;
      const a = [p1[0] + (p0[0] - p1[0]) * t1, p1[1] + (p0[1] - p1[1]) * t1];
      const b = [p1[0] + (p2[0] - p1[0]) * t2, p1[1] + (p2[1] - p1[1]) * t2];

      const steps = angle < 2.2 ? 7 : 5;
      for (let s = 0; s <= steps; s++) {
        const u = s / steps;
        const iu = 1 - u;
        out.push([
          Number((iu * iu * a[0] + 2 * iu * u * p1[0] + u * u * b[0]).toFixed(6)),
          Number((iu * iu * a[1] + 2 * iu * u * p1[1] + u * u * b[1]).toFixed(6))
        ]);
      }
    }
    out.push(pts[pts.length - 1]);
    return out;
  }

  // Build route corridor GeoJSON from official GTFS shapes
  function buildRouteGeoJSON(data) {
    const routeById = Object.fromEntries(data.routes.map((r) => [r.id, r]));
    const seenShapeByRoute = {};
    const features = [];

    for (const trip of data.schedules.weekday) {
      const key = trip.r + ":" + trip.sh;
      if (seenShapeByRoute[key]) continue;
      seenShapeByRoute[key] = true;
      const rawCoords = data.shapes[trip.sh];
      if (!rawCoords || rawCoords.length < 2) continue;
      const route = routeById[trip.r];
      if (!route) continue;
      const coords = roundShapeCoords(rawCoords, route.type === "ferry" ? 185 : 35);
      features.push({
        type: "Feature",
        properties: {
          routeId: route.id,
          type: route.type,
          operator: route.operator || "nycferry",
          color: route.color,
          shapeId: trip.sh
        },
        geometry: {
          type: "LineString",
          coordinates: coords
        }
      });
    }
    return { type: "FeatureCollection", features };
  }

  // Build a crisp multi-deck 3D NYC Ferry catamaran mesh in Three.js
  // Local space: +Y is forward (north / bow), +Z is up, X is port/starboard
  function createCatamaranMesh(colorHex) {
    const group = new THREE.Group();
    const hullMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.35,
      metalness: 0.08
    });
    const darkGlassMat = new THREE.MeshStandardMaterial({
      color: 0x1c2c3d,
      roughness: 0.18,
      metalness: 0.45
    });
    const deckMat = new THREE.MeshStandardMaterial({
      color: 0xdfe4ea,
      roughness: 0.65,
      metalness: 0.05
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(colorHex),
      roughness: 0.38,
      metalness: 0.12
    });
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x3a7ca5,
      transparent: true,
      opacity: 0.24,
      depthWrite: false
    });

    // Soft water contact shadow
    const shadowGeo = new THREE.PlaneGeometry(0.46, 1.18);
    const shadow = new THREE.Mesh(shadowGeo, shadowMat);
    shadow.position.set(0, -0.02, 0.005);
    group.add(shadow);

    // Selection halo ring (hidden unless selected/followed)
    const haloGeo = new THREE.RingGeometry(0.56, 0.68, 32);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const halo = new THREE.Mesh(haloGeo, haloMat);
    halo.position.set(0, 0, 0.015);
    halo.scale.set(0.75, 1.25, 1);
    halo.visible = false;
    halo.name = "selectionHalo";
    group.add(halo);

    // Twin catamaran hulls
    const hullGeo = new THREE.BoxGeometry(0.11, 0.96, 0.1);
    const portHull = new THREE.Mesh(hullGeo, hullMat);
    portHull.position.set(-0.14, 0, 0.06);
    const stbdHull = new THREE.Mesh(hullGeo, hullMat);
    stbdHull.position.set(0.14, 0, 0.06);
    group.add(portHull, stbdHull);

    // Tapered bow wedges on each hull
    const bowGeo = new THREE.ConeGeometry(0.075, 0.22, 4);
    bowGeo.rotateY(Math.PI / 4);
    const portBow = new THREE.Mesh(bowGeo, hullMat);
    portBow.position.set(-0.14, 0.54, 0.06);
    portBow.scale.set(1.0, 1.0, 0.72);
    const stbdBow = new THREE.Mesh(bowGeo, hullMat);
    stbdBow.position.set(0.14, 0.54, 0.06);
    stbdBow.scale.set(1.0, 1.0, 0.72);
    group.add(portBow, stbdBow);

    // Main cross-deck platform
    const mainDeck = new THREE.Mesh(new THREE.BoxGeometry(0.39, 0.94, 0.055), deckMat);
    mainDeck.position.set(0, 0.01, 0.12);
    group.add(mainDeck);

    // Lower cabin with route accent stripe + wraparound tinted glass
    const cabinBase = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.72, 0.08), hullMat);
    cabinBase.position.set(0, -0.02, 0.185);
    group.add(cabinBase);

    const lowerStripe = new THREE.Mesh(new THREE.BoxGeometry(0.362, 0.73, 0.032), accentMat);
    lowerStripe.position.set(0, -0.02, 0.165);
    group.add(lowerStripe);

    const lowerWindows = new THREE.Mesh(new THREE.BoxGeometry(0.358, 0.66, 0.055), darkGlassMat);
    lowerWindows.position.set(0, -0.01, 0.245);
    lowerWindows.name = "lowerWindows";
    group.add(lowerWindows);

    // Upper passenger deck
    const upperDeck = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.66, 0.035), hullMat);
    upperDeck.position.set(0, -0.04, 0.285);
    group.add(upperDeck);

    // Upper wheelhouse / enclosed lounge with distinctive route-colored roof
    const wheelhouse = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.44, 0.085), darkGlassMat);
    wheelhouse.position.set(0, 0.04, 0.34);
    wheelhouse.name = "wheelhouse";
    group.add(wheelhouse);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.50, 0.038), accentMat);
    roof.position.set(0, 0.02, 0.395);
    roof.name = "roof";
    group.add(roof);

    // Festive Polar Express glowing extras (hidden unless Polar Express mode is active)
    const polarGroup = new THREE.Group();
    polarGroup.name = "polarExtras";
    polarGroup.visible = false;

    const bulbGeo = new THREE.SphereGeometry(0.022, 6, 6);
    const bulbColors = [0xffd966, 0xef4444, 0x22c55e, 0xfff3b0];
    for (let i = -3; i <= 3; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: bulbColors[(i + 7) % bulbColors.length] });
      const bL = new THREE.Mesh(bulbGeo, mat);
      bL.position.set(-0.185, i * 0.1, 0.30);
      const bR = new THREE.Mesh(bulbGeo, mat);
      bR.position.set(0.185, i * 0.1, 0.30);
      polarGroup.add(bL, bR);
    }

    // Golden bow headlamp beam shining across midnight water
    const beamGeo = new THREE.ConeGeometry(0.34, 1.35, 16, 1, true);
    beamGeo.rotateX(Math.PI);
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xffe484,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const bowBeam = new THREE.Mesh(beamGeo, beamMat);
    bowBeam.position.set(0, 1.15, 0.10);
    polarGroup.add(bowBeam);

    // Subtle festive gold roof rim
    const goldTrim = new THREE.Mesh(
      new THREE.BoxGeometry(0.33, 0.52, 0.014),
      new THREE.MeshBasicMaterial({ color: 0xf5c542 })
    );
    goldTrim.position.set(0, 0.02, 0.422);
    polarGroup.add(goldTrim);

    group.add(polarGroup);

    group.userData = {
      routeColor: colorHex,
      accentMat,
      darkGlassMat,
      wakeMat: null,
      centerFoamMat: null,
      polarGroup
    };

    // White mast / radar arch + bow headlight + port/starboard nav lights
    const mast = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.14), hullMat);
    mast.position.set(0, 0.12, 0.47);
    group.add(mast);

    const navWhite = new THREE.Mesh(
      new THREE.SphereGeometry(0.032, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xfff8dc })
    );
    navWhite.position.set(0, 0.12, 0.54);
    group.add(navWhite);

    const bowLight = new THREE.Mesh(
      new THREE.SphereGeometry(0.026, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    bowLight.position.set(0, 0.49, 0.17);
    group.add(bowLight);

    const portLight = new THREE.Mesh(
      new THREE.SphereGeometry(0.022, 6, 6),
      new THREE.MeshBasicMaterial({ color: 0xef4444 })
    );
    portLight.position.set(-0.18, 0.34, 0.25);
    const stbdLight = new THREE.Mesh(
      new THREE.SphereGeometry(0.022, 6, 6),
      new THREE.MeshBasicMaterial({ color: 0x22c55e })
    );
    stbdLight.position.set(0.18, 0.34, 0.25);
    group.add(portLight, stbdLight);

    // Animated V-shaped foam wake trailing behind stern (-Y)
    const wakeGroup = new THREE.Group();
    wakeGroup.name = "wakeGroup";
    const wakeMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.46,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const armGeo = new THREE.PlaneGeometry(0.08, 1.35);
    const leftWake = new THREE.Mesh(armGeo, wakeMat);
    leftWake.position.set(-0.24, -1.02, 0.012);
    leftWake.rotation.z = -0.22;
    const rightWake = new THREE.Mesh(armGeo, wakeMat);
    rightWake.position.set(0.24, -1.02, 0.012);
    rightWake.rotation.z = 0.22;
    const centerFoamMat = new THREE.MeshBasicMaterial({
      color: 0xeef7ff,
      transparent: true,
      opacity: 0.32,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const centerFoam = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.92), centerFoamMat);
    centerFoam.position.set(0, -0.84, 0.01);
    wakeGroup.add(leftWake, rightWake, centerFoam);
    group.add(wakeGroup);

    if (group.userData) {
      group.userData.wakeMat = wakeMat;
      group.userData.centerFoamMat = centerFoamMat;
    }

    return group;
  }

  function applyPolarStyleToVessel(group, isPolar) {
    const ud = group && group.userData;
    if (!ud || !ud.polarGroup) return;
    ud.polarGroup.visible = isPolar;
    if (ud.darkGlassMat) {
      ud.darkGlassMat.color.setHex(isPolar ? 0xffd966 : 0x1c2c3d);
      ud.darkGlassMat.emissive.setHex(isPolar ? 0xf59e0b : 0x000000);
      ud.darkGlassMat.emissiveIntensity = isPolar ? 0.72 : 0;
    }
    if (ud.wakeMat) {
      ud.wakeMat.color.setHex(isPolar ? 0xffe484 : 0xffffff);
      ud.wakeMat.opacity = isPolar ? 0.62 : 0.46;
    }
    if (ud.centerFoamMat) {
      ud.centerFoamMat.color.setHex(isPolar ? 0xffefc0 : 0xeef7ff);
      ud.centerFoamMat.opacity = isPolar ? 0.42 : 0.32;
    }
  }

  // Build a crisp 3D Rockaway Shuttle Bus mesh
  function createBusMesh(colorHex) {
    const group = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.62, 0.18),
      new THREE.MeshStandardMaterial({ color: new THREE.Color(colorHex), roughness: 0.4 })
    );
    body.position.set(0, 0, 0.10);
    const roof = new THREE.Mesh(
      new THREE.BoxGeometry(0.20, 0.58, 0.04),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 })
    );
    roof.position.set(0, 0, 0.20);
    const windows = new THREE.Mesh(
      new THREE.BoxGeometry(0.228, 0.52, 0.065),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.2, metalness: 0.5 })
    );
    windows.position.set(0, 0.02, 0.13);
    const headLight = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.02, 0.03),
      new THREE.MeshBasicMaterial({ color: 0xfff8dc })
    );
    headLight.position.set(0, 0.315, 0.08);
    const tailLight = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.02, 0.03),
      new THREE.MeshBasicMaterial({ color: 0xef4444 })
    );
    tailLight.position.set(0, -0.315, 0.08);
    const halo = new THREE.Mesh(
      new THREE.RingGeometry(0.36, 0.44, 24),
      new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
    );
    halo.position.set(0, 0, 0.015);
    halo.scale.set(0.8, 1.3, 1);
    halo.visible = false;
    halo.name = "selectionHalo";

    group.add(body, roof, windows, headLight, tailLight, halo);
    return group;
  }

  function lerpAngleDeg(current, target, alpha) {
    let diff = ((target - current + 540) % 360) - 180;
    return current + diff * alpha;
  }

  class HarborMap3D {
    constructor(containerId, overlayId, data, callbacks) {
      this.data = data;
      this.callbacks = callbacks || {};
      this.overlay = document.getElementById(overlayId);
      this.vehicles = [];
      this.layers = { nycferry: true, nyww: true, njregional: true, buses: true, piers: true, landmarks: true };
      this.selectedRouteId = null;
      this.selectedVehicleId = null;
      this.selectedStopId = null;
      this.followVehicleId = null;
      this.followFlyUntil = 0;
      this.followZoom = null;
      this.smoothFollowBearing = null;
      this.lastFrameDt = 0.016;
      this.polarMode = false;
      this.directionsGeoJSON = null;
      this.userLocation = null;
      this.reports = [];
      this.followCameraHeadingLocked = true;

      this.pierEls = new Map();
      this.landmarkEls = new Map();
      this.vesselEls = new Map();
      this.reportEls = new Map();
      this.userLocEl = null;

      this.anchorMerc = maplibregl.MercatorCoordinate.fromLngLat([ANCHOR_LNG, ANCHOR_LAT], 0);
      this.meterScale = this.anchorMerc.meterInMercatorCoordinateUnits();

      // Three.js scene state
      this.scene = new THREE.Scene();
      this.camera = new THREE.Camera();
      this.renderer = null;
      this.vehicleMeshes = new Map(); // tripId -> { group, routeId, type }
      this.setupLighting();

      // Create MapLibre map
      this.map = new maplibregl.Map({
        container: containerId,
        style: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
        center: [-74.006, 40.722],
        zoom: 11.75,
        pitch: 46,
        bearing: -10,
        antialias: true,
        maxPitch: 72,
        minZoom: 9.0,
        maxZoom: 18
      });

      this.map.on("load", () => {
        applySubwazePalette(this.map);
        this.addRouteLayers();
        this.addDirectionsLayer();
        this.addThreeLayer();
        this.initOverlayElements();
        if (this.callbacks.onReady) this.callbacks.onReady();
      });

      this.map.on("render", () => {
        this.updateOverlayPositions();
      });

      this.map.on("rotate", () => {
        if (this.callbacks.onBearingChange) {
          this.callbacks.onBearingChange(this.map.getBearing());
        }
      });

      this.map.on("moveend", () => {
        if (this.callbacks.onCameraChange) {
          this.callbacks.onCameraChange(this.getCameraState());
        }
      });

      this.map.on("dragstart", () => {
        this.followCameraHeadingLocked = false;
      });
    }

    setupLighting() {
      const ambient = new THREE.AmbientLight(0xf6f8fb, 0.95);
      const hemi = new THREE.HemisphereLight(0xffffff, 0x89cff0, 0.78);
      const sun = new THREE.DirectionalLight(0xfffaf0, 1.15);
      sun.position.set(120, -160, 260);
      const fill = new THREE.DirectionalLight(0xcce2f7, 0.42);
      fill.position.set(-140, 120, 120);
      this.scene.add(ambient, hemi, sun, fill);
    }

    addRouteLayers() {
      const geojson = buildRouteGeoJSON(this.data);
      this.map.addSource("ferrywaze-routes", {
        type: "geojson",
        data: geojson
      });

      // Outer white glowing border (subwaze signature corridor look!)
      this.map.addLayer({
        id: "ferrywaze-route-casing-ferry",
        type: "line",
        source: "ferrywaze-routes",
        filter: ["==", ["get", "type"], "ferry"],
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": "#ffffff",
          "line-width": ["interpolate", ["linear"], ["zoom"], 10, 4.2, 13, 8.2, 16, 13],
          "line-opacity": 0.92
        }
      });

      // Inner route-colored ferry line
      this.map.addLayer({
        id: "ferrywaze-route-line-ferry",
        type: "line",
        source: "ferrywaze-routes",
        filter: ["==", ["get", "type"], "ferry"],
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": ["get", "color"],
          "line-width": ["interpolate", ["linear"], ["zoom"], 10, 2.2, 13, 4.4, 16, 6.8],
          "line-opacity": 0.92
        }
      });

      // Subtle dashed street lines for Rockaway free shuttle buses
      this.map.addLayer({
        id: "ferrywaze-route-line-bus",
        type: "line",
        source: "ferrywaze-routes",
        filter: ["==", ["get", "type"], "bus"],
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": ["get", "color"],
          "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1.8, 14, 3.6],
          "line-dasharray": [2.2, 1.8],
          "line-opacity": 0.85
        }
      });

      // Click on route line selects route
      const onRouteClick = (e) => {
        const feat = e.features && e.features[0];
        if (feat && this.callbacks.onRouteClick) {
          this.callbacks.onRouteClick(feat.properties.routeId);
        }
      };
      this.map.on("click", "ferrywaze-route-line-ferry", onRouteClick);
      this.map.on("mouseenter", "ferrywaze-route-line-ferry", () => {
        this.map.getCanvas().style.cursor = "pointer";
      });
      this.map.on("mouseleave", "ferrywaze-route-line-ferry", () => {
        this.map.getCanvas().style.cursor = "";
      });
    }

    addDirectionsLayer() {
      this.map.addSource("ferrywaze-directions", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] }
      });

      this.map.addLayer({
        id: "ferrywaze-dir-halo",
        type: "line",
        source: "ferrywaze-directions",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": "#ffffff",
          "line-width": ["interpolate", ["linear"], ["zoom"], 10, 10, 14, 15],
          "line-opacity": 0.96
        }
      });

      this.map.addLayer({
        id: "ferrywaze-dir-line",
        type: "line",
        source: "ferrywaze-directions",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": "#001d41",
          "line-width": ["interpolate", ["linear"], ["zoom"], 10, 4.5, 14, 6.5],
          "line-opacity": 0.98
        }
      });
    }

    addThreeLayer() {
      const self = this;
      const customLayer = {
        id: "ferrywaze-3d-vessels",
        type: "custom",
        renderingMode: "3d",
        onAdd(map, gl) {
          self.renderer = new THREE.WebGLRenderer({
            canvas: map.getCanvas(),
            context: gl,
            antialias: true
          });
          self.renderer.autoClear = false;
        },
        render(gl, matrix) {
          if (!self.renderer) return;
          const nowSec = performance.now() / 1000;
          self.syncVesselMeshes(nowSec);

          const m = new THREE.Matrix4().fromArray(matrix);
          const l = new THREE.Matrix4()
            .makeTranslation(self.anchorMerc.x, self.anchorMerc.y, 0)
            .scale(new THREE.Vector3(self.meterScale, -self.meterScale, self.meterScale));

          self.camera.projectionMatrix = m.multiply(l);
          self.renderer.resetState();
          self.renderer.render(self.scene, self.camera);
          self.map.triggerRepaint();
        }
      };
      this.map.addLayer(customLayer);
    }

    isVehicleVisible(v) {
      if (v.type === "bus") return this.layers.buses;
      if (v.operator === "nyww") return this.layers.nyww;
      if (v.operator === "njregional") return this.layers.njregional;
      return this.layers.nycferry;
    }

    syncVesselMeshes(nowSec) {
      const activeIds = new Set();
      const zoom = this.map.getZoom();
      // Keep 3D vessels heroically legible from wide overview all the way into ride-along chase cam
      const baseScale = zoom < 11.5 ? 290 : zoom < 13 ? 210 : zoom < 14.8 ? 140 : 96;

      for (const v of this.vehicles) {
        if (!this.isVehicleVisible(v)) continue;

        activeIds.add(v.id);
        let entry = this.vehicleMeshes.get(v.id);
        if (!entry) {
          const group = v.type === "ferry" ? createCatamaranMesh(v.color) : createBusMesh(v.color);
          applyPolarStyleToVessel(group, this.polarMode);
          this.scene.add(group);
          entry = { group, routeId: v.routeId, type: v.type, smoothBearing: v.bearing };
          this.vehicleMeshes.set(v.id, entry);
        }

        // Smooth shortest-arc heading interpolation so turns glide naturally
        const turnAlpha = 1 - Math.exp(-6.5 * (this.lastFrameDt || 0.016));
        entry.smoothBearing = lerpAngleDeg(entry.smoothBearing, v.bearing, turnAlpha);

        const merc = maplibregl.MercatorCoordinate.fromLngLat([v.lon, v.lat], 0);
        const dx = (merc.x - this.anchorMerc.x) / this.meterScale;
        const dy = -(merc.y - this.anchorMerc.y) / this.meterScale;

        const isSelected = v.id === this.selectedVehicleId || v.id === this.followVehicleId;
        const sizeBoost = v.type === "ferry" ? 1.25 : 1;
        const scale = (isSelected ? baseScale * 1.18 : baseScale) * sizeBoost;

        entry.group.position.set(dx, dy, 0);
        // Heading: GTFS bearing is degrees clockwise from North (0 = +Y, 90 = +X)
        const rad = (-entry.smoothBearing * Math.PI) / 180;
        entry.group.rotation.z = rad;

        if (v.type === "ferry") {
          // Gentle harbor wave bob + subtle bow pitch
          const phase = (parseInt(v.id, 10) || 0) * 1.37;
          entry.group.position.z = Math.sin(nowSec * 1.8 + phase) * 1.8;
          entry.group.rotation.x = Math.sin(nowSec * 1.4 + phase) * 0.035;
          const wake = entry.group.getObjectByName("wakeGroup");
          if (wake) {
            wake.visible = !v.docked;
            const pulse = 0.88 + Math.sin(nowSec * 3.1 + phase) * 0.14;
            wake.scale.set(1, pulse, 1);
          }
        }

        const halo = entry.group.getObjectByName("selectionHalo");
        if (halo) halo.visible = isSelected;

        // Dim non-selected route vehicles softly when a route is highlighted
        const dim = this.selectedRouteId && v.routeId !== this.selectedRouteId && !isSelected;
        entry.group.visible = true;
        entry.group.scale.set(scale * (dim ? 0.72 : 1), scale * (dim ? 0.72 : 1), scale * (dim ? 0.72 : 1));
      }

      for (const [id, entry] of this.vehicleMeshes.entries()) {
        if (!activeIds.has(id)) {
          this.scene.remove(entry.group);
          this.vehicleMeshes.delete(id);
        }
      }
    }

    initOverlayElements() {
      const routeById = Object.fromEntries(this.data.routes.map((r) => [r.id, r]));

      // Ferry landings
      for (const stop of Object.values(this.data.stops)) {
        if (!stop.isFerry) continue;
        const el = document.createElement("div");
        const sideClass = LABEL_LEFT_PIERS.has(stop.id)
          ? "pier-left"
          : LABEL_RIGHT_PIERS.has(stop.id)
            ? "pier-right"
            : "";
        el.className = "pier-marker" + (sideClass ? " " + sideClass : "");
        const maxPills = 5;
        const shownPills = stop.routes.slice(0, maxPills);
        const extraPills = stop.routes.length - shownPills.length;
        const pills = shownPills
          .map((rid) => {
            const r = routeById[rid];
            if (!r) return "";
            return `<span class="route-bullet sm" style="background:${r.color};color:${r.textColor}">${r.shortName}</span>`;
          })
          .join("") + (extraPills > 0 ? `<span class="pier-more">+${extraPills}</span>` : "");
        el.innerHTML = `
          <div class="pier-name">${escapeHtml(shortenPierName(stop.name))}</div>
          <div class="pier-pills">${pills}</div>
          <div class="pier-anchor-dot"></div>
        `;
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          if (this.callbacks.onStopClick) this.callbacks.onStopClick(stop.id);
        });
        this.overlay.appendChild(el);
        this.pierEls.set(stop.id, { el, stop });
      }

      // Bridges & harbor landmarks
      for (const lm of BRIDGES_AND_LANDMARKS) {
        const el = document.createElement("div");
        el.className = "landmark-marker";
        el.textContent = lm.name;
        this.overlay.appendChild(el);
        this.landmarkEls.set(lm.name, { el, lm });
      }
    }

    setVehiclesFrame(vehicles, dt) {
      this.vehicles = vehicles;
      this.lastFrameDt = dt || 0.016;
      if (this.followVehicleId && this.followCameraHeadingLocked && performance.now() >= this.followFlyUntil) {
        const target = this.vehicles.find((v) => v.id === this.followVehicleId);
        if (target) {
          const alpha = 1 - Math.exp(-3.2 * this.lastFrameDt);
          this.smoothFollowBearing =
            this.smoothFollowBearing === null
              ? target.bearing
              : lerpAngleDeg(this.smoothFollowBearing, target.bearing, alpha);
          const nextZoom = this.followZoom !== null ? this.followZoom : Math.max(this.map.getZoom(), 15.1);
          this.map.jumpTo({
            center: [target.lon, target.lat],
            bearing: this.smoothFollowBearing,
            pitch: 64,
            zoom: nextZoom
          });
        }
      }
      this.updateOverlayPositions();
    }

    setVehicles(vehicles) {
      this.setVehiclesFrame(vehicles, 0.016);
    }

    setPolarMode(enabled) {
      this.polarMode = Boolean(enabled);
      applySubwazePalette(this.map, this.polarMode);
      if (this.map.getLayer("ferrywaze-route-casing-ferry")) {
        this.map.setPaintProperty("ferrywaze-route-casing-ferry", "line-color", this.polarMode ? "#f5c542" : "#ffffff");
        this.map.setPaintProperty("ferrywaze-route-casing-ferry", "line-opacity", this.polarMode ? 0.72 : 0.92);
      }
      if (this.map.getLayer("ferrywaze-dir-halo")) {
        this.map.setPaintProperty("ferrywaze-dir-halo", "line-color", this.polarMode ? "#f5c542" : "#ffffff");
      }
      for (const entry of this.vehicleMeshes.values()) {
        applyPolarStyleToVessel(entry.group, this.polarMode);
      }
      this.map.triggerRepaint();
    }

    setLayers(layers) {
      this.layers = { ...this.layers, ...layers };
      this.applyRouteStyling();
      this.updateOverlayPositions();
      this.map.triggerRepaint();
    }

    setSelectedRoute(routeId) {
      this.selectedRouteId = routeId;
      this.applyRouteStyling();
      this.updateOverlayPositions();
    }

    setSelectedStop(stopId) {
      this.selectedStopId = stopId;
      for (const [id, entry] of this.pierEls.entries()) {
        entry.el.classList.toggle("selected", id === stopId);
      }
    }

    setSelectedVehicle(vehicleId) {
      this.selectedVehicleId = vehicleId;
      this.updateOverlayPositions();
      this.map.triggerRepaint();
    }

    setFollowVehicle(vehicleId) {
      this.followVehicleId = vehicleId;
      this.followCameraHeadingLocked = Boolean(vehicleId);
      this.smoothFollowBearing = null;
      this.followZoom = null;
      if (vehicleId) {
        const v = this.vehicles.find((x) => x.id === vehicleId);
        if (v) {
          this.smoothFollowBearing = v.bearing;
          this.followZoom = 15.5;
          this.followFlyUntil = performance.now() + 1300;
          this.map.flyTo({
            center: [v.lon, v.lat],
            bearing: v.bearing,
            pitch: 64,
            zoom: 15.5,
            duration: 1200,
            essential: true
          });
        }
      }
      this.updateOverlayPositions();
      this.map.triggerRepaint();
    }

    applyRouteStyling() {
      if (!this.map.getLayer("ferrywaze-route-line-ferry")) return;
      const rId = this.selectedRouteId;
      const showBus = this.layers.buses;
      const allowedOps = [];
      if (this.layers.nycferry) allowedOps.push("nycferry");
      if (this.layers.nyww) allowedOps.push("nyww");
      if (this.layers.njregional) allowedOps.push("njregional");

      const opFilter = allowedOps.length
        ? ["all", ["==", ["get", "type"], "ferry"], ["in", ["get", "operator"], ["literal", allowedOps]]]
        : ["==", ["get", "routeId"], "__none__"];

      this.map.setFilter("ferrywaze-route-casing-ferry", opFilter);
      this.map.setFilter("ferrywaze-route-line-ferry", opFilter);
      this.map.setLayoutProperty("ferrywaze-route-line-bus", "visibility", showBus ? "visible" : "none");

      if (rId) {
        this.map.setPaintProperty("ferrywaze-route-line-ferry", "line-opacity", [
          "case", ["==", ["get", "routeId"], rId], 1.0, 0.16
        ]);
        this.map.setPaintProperty("ferrywaze-route-casing-ferry", "line-opacity", [
          "case", ["==", ["get", "routeId"], rId], 1.0, 0.18
        ]);
        this.map.setPaintProperty("ferrywaze-route-line-bus", "line-opacity", [
          "case", ["==", ["get", "routeId"], rId], 1.0, 0.16
        ]);
      } else {
        this.map.setPaintProperty("ferrywaze-route-line-ferry", "line-opacity", 0.90);
        this.map.setPaintProperty("ferrywaze-route-casing-ferry", "line-opacity", 0.90);
        this.map.setPaintProperty("ferrywaze-route-line-bus", "line-opacity", 0.85);
      }
    }

    setDirectionsPath(coords) {
      const src = this.map.getSource("ferrywaze-directions");
      if (!src) return;
      if (!coords || coords.length < 2) {
        src.setData({ type: "FeatureCollection", features: [] });
        return;
      }
      src.setData({
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: {},
            geometry: { type: "LineString", coordinates: coords }
          }
        ]
      });
      this.fitCoordinates(coords, { padding: { top: 80, right: 60, bottom: 90, left: 320 } });
    }

    setUserLocation(lngLat) {
      this.userLocation = lngLat;
      if (lngLat && !this.userLocEl) {
        this.userLocEl = document.createElement("div");
        this.userLocEl.className = "user-loc-dot";
        this.overlay.appendChild(this.userLocEl);
      }
      this.updateOverlayPositions();
    }

    setReports(reports) {
      this.reports = reports;
      for (const entry of this.reportEls.values()) {
        entry.el.remove();
      }
      this.reportEls.clear();
      for (const rep of reports) {
        const el = document.createElement("div");
        el.className = "report-pin";
        el.textContent = rep.label;
        this.overlay.appendChild(el);
        this.reportEls.set(rep.id, { el, rep });
      }
      this.updateOverlayPositions();
    }

    updateOverlayPositions() {
      if (!this.map) return;
      const w = this.map.getContainer().clientWidth;
      const h = this.map.getContainer().clientHeight;
      const zoom = this.map.getZoom();

      // Update landing labels (de-clutter at far zoom by showing major hubs first)
      const majorHubs = new Set([
        "87", "17", "20", "89", "137", "23", "88", "112", "138", "136", "11",
        "NW_11", "NW_10", "NW_17", "NW_5", "NW_20", "NW_30", "NW_2", "NJ_LSP", "NJ_HIGHLANDS", "NJ_AHL"
      ]);
      for (const [id, entry] of this.pierEls.entries()) {
        const show = this.layers.piers && (zoom >= 12.1 || majorHubs.has(id) || id === this.selectedStopId);
        if (!show) {
          entry.el.style.display = "none";
          continue;
        }
        const pt = this.map.project([entry.stop.lon, entry.stop.lat]);
        if (pt.x < -80 || pt.x > w + 80 || pt.y < -40 || pt.y > h + 40) {
          entry.el.style.display = "none";
        } else {
          entry.el.style.display = "flex";
          entry.el.style.left = pt.x + "px";
          entry.el.style.top = (pt.y - 2) + "px";
          entry.el.style.opacity = this.selectedRouteId && !entry.stop.routes.includes(this.selectedRouteId) ? "0.38" : "1";
        }
      }

      // Update landmarks (only show bridge/island micro-labels at zoomed-in views)
      for (const entry of this.landmarkEls.values()) {
        const show = this.layers.landmarks && zoom >= 13.6;
        if (!show) {
          entry.el.style.display = "none";
          continue;
        }
        const pt = this.map.project([entry.lm.lon, entry.lm.lat]);
        if (pt.x < -80 || pt.x > w + 80 || pt.y < -30 || pt.y > h + 30) {
          entry.el.style.display = "none";
        } else {
          entry.el.style.display = "block";
          entry.el.style.left = pt.x + "px";
          entry.el.style.top = pt.y + "px";
        }
      }

      // Update vessel callout badges
      const seen = new Set();
      const compactMode = zoom < 13.4;
      for (const v of this.vehicles) {
        if (!this.isVehicleVisible(v)) continue;

        seen.add(v.id);
        let el = this.vesselEls.get(v.id);
        if (!el) {
          el = document.createElement("div");
          el.className = "vessel-marker";
          el.innerHTML = `
            <div class="vessel-callout">
              <span class="route-bullet sm"></span>
              <span class="vessel-label-text"></span>
            </div>
            <div class="vessel-stem"></div>
          `;
          el.addEventListener("click", (e) => {
            e.stopPropagation();
            if (this.callbacks.onVehicleClick) this.callbacks.onVehicleClick(v.id);
          });
          this.overlay.appendChild(el);
          this.vesselEls.set(v.id, el);
        }

        const isSel = v.id === this.selectedVehicleId || v.id === this.followVehicleId;
        el.classList.toggle("selected", isSel);
        el.classList.toggle("compact", compactMode && !isSel);

        const callout = el.querySelector(".vessel-callout");
        callout.style.borderColor = isSel ? v.color : "";
        const bullet = el.querySelector(".route-bullet");
        bullet.style.background = v.color;
        bullet.style.color = v.textColor;
        bullet.textContent = v.routeShort;
        const label = el.querySelector(".vessel-label-text");
        label.textContent = v.badgeText;

        const pt = this.map.project([v.lon, v.lat]);
        if (pt.x < -80 || pt.x > w + 80 || pt.y < -60 || pt.y > h + 60) {
          el.style.display = "none";
        } else {
          el.style.display = "flex";
          el.style.left = pt.x + "px";
          const yLift = v.type === "ferry" ? (zoom >= 14.5 ? 30 : 14) : (zoom >= 14.5 ? 24 : 12);
          el.style.top = (pt.y - yLift) + "px";
          el.style.opacity = this.selectedRouteId && v.routeId !== this.selectedRouteId && !isSel ? "0.28" : "1";
        }
      }
      for (const [id, el] of this.vesselEls.entries()) {
        if (!seen.has(id)) {
          el.remove();
          this.vesselEls.delete(id);
        }
      }

      // User location dot
      if (this.userLocEl && this.userLocation) {
        const pt = this.map.project(this.userLocation);
        this.userLocEl.style.left = pt.x + "px";
        this.userLocEl.style.top = pt.y + "px";
      }

      // Community report pins
      for (const entry of this.reportEls.values()) {
        const pt = this.map.project([entry.rep.lon, entry.rep.lat]);
        entry.el.style.left = pt.x + "px";
        entry.el.style.top = (pt.y - 18) + "px";
      }
    }

    flyToStop(stop) {
      this.followCameraHeadingLocked = false;
      this.map.flyTo({
        center: [stop.lon, stop.lat],
        zoom: 14.6,
        pitch: 56,
        speed: 1.25
      });
    }

    flyToRoute(routeId) {
      const coords = [];
      for (const trip of this.data.schedules.weekday) {
        if (trip.r !== routeId) continue;
        const sh = this.data.shapes[trip.sh];
        if (sh) coords.push(...sh);
      }
      if (coords.length > 1) {
        this.fitCoordinates(coords, {
          padding: { top: 64, right: 64, bottom: 86, left: window.innerWidth > 680 ? 330 : 40 },
          pitch: 42
        });
      }
    }

    fitCoordinates(coords, opts = {}) {
      let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
      for (const [lon, lat] of coords) {
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      }
      this.followCameraHeadingLocked = false;
      this.map.fitBounds([[minLon, minLat], [maxLon, maxLat]], {
        padding: opts.padding || { top: 64, right: 64, bottom: 86, left: 320 },
        pitch: opts.pitch ?? 44,
        maxZoom: 15.2,
        duration: 850
      });
    }

    faceNorth() {
      this.map.easeTo({ bearing: 0, duration: 450 });
    }

    zoomBy(delta) {
      const target = Math.max(this.map.getMinZoom(), Math.min(this.map.getMaxZoom(), this.map.getZoom() + delta));
      if (this.followVehicleId) {
        this.followZoom = target;
        this.followFlyUntil = performance.now() + 260;
      }
      this.map.easeTo({ zoom: target, duration: 220 });
    }

    nudge(dx, dy, dBearing = 0, dZoom = 0) {
      if (dZoom && !dx && !dy && !dBearing) {
        this.zoomBy(dZoom);
        return;
      }
      this.followCameraHeadingLocked = false;
      if (dx || dy) this.map.panBy([dx, dy], { duration: 120 });
      if (dBearing) this.map.easeTo({ bearing: this.map.getBearing() + dBearing, duration: 120 });
      if (dZoom) this.map.easeTo({ zoom: this.map.getZoom() + dZoom, duration: 150 });
    }

    getCameraState() {
      const c = this.map.getCenter();
      return {
        lat: Number(c.lat.toFixed(4)),
        lng: Number(c.lng.toFixed(4)),
        z: Number(this.map.getZoom().toFixed(2)),
        b: Number(this.map.getBearing().toFixed(1)),
        p: Number(this.map.getPitch().toFixed(1))
      };
    }

    applyCameraState(s) {
      if (!s) return;
      this.map.jumpTo({
        center: [s.lng, s.lat],
        zoom: s.z,
        bearing: s.b || 0,
        pitch: s.p ?? 48
      });
    }
  }

  function shortenPierName(name) {
    return String(name || "")
      .replace(/\(E R A\)/g, "(ER-A)")
      .replace(/\(E R B\)/g, "(ER-B)")
      .replace("Midtown West 39th St-Pier 79", "Midtown W 39th")
      .replace("Midtown / W. 39th St.", "Midtown W 39th")
      .replace("Atlantic Ave/BBP Pier 6", "BBP Pier 6")
      .replace("Battery Park City/Vesey St.", "BPC / Brookfield")
      .replace("Brookfield Place Terminal", "BPC / Brookfield")
      .replace("Brookfield Place", "BPC / Brookfield")
      .replace("Wall St/Pier 11", "Wall St / Pier 11")
      .replace("Pier 11 / Wall St.", "Wall St / Pier 11")
      .replace("Dumbo/Fulton Ferry", "DUMBO")
      .replace("Red Hook/Atlantic Basin", "Red Hook")
      .replace("Sunset Park/BAT", "Sunset Park")
      .replace("Hunters Point South", "Hunters Pt S")
      .replace("North Williamsburg", "N Williamsburg")
      .replace("South Williamsburg", "S Williamsburg")
      .replace("Brooklyn Navy Yard", "Navy Yard")
      .replace("Port Imperial / Weehawken", "Port Imperial")
      .replace("Hoboken / NJ Transit Terminal", "Hoboken / NJT")
      .replace("Hoboken 14th Street", "Hoboken 14th")
      .replace("Liberty Harbor / Marin Blvd.", "Liberty Harbor")
      .replace("Edgewater Ferry Landing", "Edgewater")
      .replace("Belford / Harbor Way", "Belford")
      .replace("Warren St (Jersey City)", "Warren St")
      .replace("Liberty Landing Marina", "Liberty Landing")
      .replace("Liberty State Park (CRRNJ)", "Liberty State Park")
      .replace("Battery Park (Castle Clinton)", "Battery Park");
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    }[ch]));
  }

  // Interactive 3D spinning showcase preview shown inside the vessel detail card
  class VesselPreview3D {
    constructor(vehicle, isPolar = false) {
      this.vehicleId = vehicle.id;
      this.disposed = false;
      this.rafId = null;

      this.el = document.createElement("canvas");
      this.el.className = "vessel-preview-canvas";

      this.renderer = new THREE.WebGLRenderer({ canvas: this.el, alpha: true, antialias: true });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.setSize(268, 148, false);

      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(34, 268 / 148, 0.1, 30);

      // Soft studio-harbor lighting tuned for daytime baby blue or Polar Express midnight
      const ambient = new THREE.AmbientLight(isPolar ? 0xbad4f5 : 0xffffff, isPolar ? 0.85 : 0.92);
      const hemi = new THREE.HemisphereLight(isPolar ? 0xdbeeff : 0xffffff, isPolar ? 0x0c2138 : 0x89cff0, isPolar ? 0.72 : 0.85);
      const key = new THREE.DirectionalLight(isPolar ? 0xffe6a3 : 0xfffaf0, isPolar ? 1.4 : 1.35);
      key.position.set(2.5, -2.2, 3.8);
      const rim = new THREE.DirectionalLight(isPolar ? 0x88bbee : 0xcceeff, 0.58);
      rim.position.set(-2.5, 2.2, 1.8);
      this.scene.add(ambient, hemi, key, rim);

      // Circular glossy harbor-water platform with gentle concentric ripple ring
      const waterMat = new THREE.MeshStandardMaterial({
        color: isPolar ? 0x16385c : 0x6ec3ec,
        roughness: 0.25,
        metalness: 0.12,
        transparent: true,
        opacity: isPolar ? 0.75 : 0.52
      });
      const waterDisc = new THREE.Mesh(new THREE.CircleGeometry(0.95, 48), waterMat);
      waterDisc.position.z = -0.01;
      const rippleMat = new THREE.MeshBasicMaterial({
        color: isPolar ? 0xf5c542 : 0xffffff,
        transparent: true,
        opacity: isPolar ? 0.52 : 0.42,
        side: THREE.DoubleSide
      });
      const ripple = new THREE.Mesh(new THREE.RingGeometry(0.68, 0.72, 48), rippleMat);
      ripple.position.z = 0.002;
      this.waterMat = waterMat;
      this.rippleMat = rippleMat;
      this.ambient = ambient;
      this.hemi = hemi;
      this.key = key;
      this.ripple = ripple;
      this.scene.add(waterDisc, ripple);

      // Reuse the exact harbor 3D model!
      this.model = vehicle.type === "ferry" ? createCatamaranMesh(vehicle.color) : createBusMesh(vehicle.color);
      applyPolarStyleToVessel(this.model, isPolar);
      const halo = this.model.getObjectByName("selectionHalo");
      if (halo) halo.visible = false;
      const wake = this.model.getObjectByName("wakeGroup");
      if (wake) wake.visible = false;
      const s = vehicle.type === "ferry" ? 1.08 : 1.35;
      this.model.scale.set(s, s, s);
      // Tilt slightly so +Y bow sits prominently facing viewer
      this.pivot = new THREE.Group();
      this.pivot.add(this.model);
      this.scene.add(this.pivot);

      // Orbit drag state
      this.yaw = 0.62;
      this.pitch = 0.44;
      this.dragging = false;
      this.lastX = 0;
      this.lastY = 0;
      this.autoSpin = true;

      this.onDown = (e) => {
        this.dragging = true;
        this.autoSpin = false;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
        this.el.setPointerCapture?.(e.pointerId);
      };
      this.onMove = (e) => {
        if (!this.dragging) return;
        const dx = e.clientX - this.lastX;
        const dy = e.clientY - this.lastY;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
        this.yaw -= dx * 0.014;
        this.pitch = Math.max(0.14, Math.min(1.22, this.pitch + dy * 0.011));
      };
      this.onUp = () => {
        this.dragging = false;
      };
      this.el.addEventListener("pointerdown", this.onDown);
      window.addEventListener("pointermove", this.onMove);
      window.addEventListener("pointerup", this.onUp);

      const startMs = performance.now();
      const loop = (nowMs) => {
        if (this.disposed) return;
        const t = (nowMs - startMs) / 1000;
        if (this.autoSpin && !this.dragging) {
          this.yaw += 0.0085;
        }
        // Gentle harbor bob & roll
        this.model.position.z = vehicle.type === "ferry" ? Math.sin(t * 2.1) * 0.018 : 0;
        this.model.rotation.x = vehicle.type === "ferry" ? Math.sin(t * 1.5) * 0.032 : 0;
        this.model.rotation.y = vehicle.type === "ferry" ? Math.cos(t * 1.3) * 0.025 : 0;
        const rp = 1 + (Math.sin(t * 2.2) * 0.05);
        this.ripple.scale.set(rp, rp, 1);

        const dist = 2.15;
        this.camera.position.set(
          Math.cos(this.yaw) * Math.cos(this.pitch) * dist,
          Math.sin(this.yaw) * Math.cos(this.pitch) * dist,
          Math.sin(this.pitch) * dist + 0.14
        );
        this.camera.up.set(0, 0, 1);
        this.camera.lookAt(0, 0, 0.16);
        this.renderer.render(this.scene, this.camera);
        this.rafId = requestAnimationFrame(loop);
      };
      this.rafId = requestAnimationFrame(loop);
    }

    setPolarMode(isPolar) {
      this.ambient.color.setHex(isPolar ? 0xbad4f5 : 0xffffff);
      this.hemi.color.setHex(isPolar ? 0xdbeeff : 0xffffff);
      this.hemi.groundColor.setHex(isPolar ? 0x0c2138 : 0x89cff0);
      this.key.color.setHex(isPolar ? 0xffe6a3 : 0xfffaf0);
      this.waterMat.color.setHex(isPolar ? 0x16385c : 0x6ec3ec);
      this.waterMat.opacity = isPolar ? 0.75 : 0.52;
      this.rippleMat.color.setHex(isPolar ? 0xf5c542 : 0xffffff);
      applyPolarStyleToVessel(this.model, isPolar);
    }

    dispose() {
      this.disposed = true;
      if (this.rafId) cancelAnimationFrame(this.rafId);
      this.el.removeEventListener("pointerdown", this.onDown);
      window.removeEventListener("pointermove", this.onMove);
      window.removeEventListener("pointerup", this.onUp);
      this.renderer.dispose();
    }
  }

  window.HarborMap3D = HarborMap3D;
  window.VesselPreview3D = VesselPreview3D;
  window.createCatamaranMesh = createCatamaranMesh;
  window.createBusMesh = createBusMesh;
  window.shortenPierName = shortenPierName;
  window.roundShapeCoords = roundShapeCoords;
})();
