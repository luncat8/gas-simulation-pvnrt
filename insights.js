// owns: history, routes and performance insight cards
// edit for: chart wiring, route table, performance readouts

const CHART_MEAN = "#e6e7ea";
const CHART_PIN = "#8ab4ff";
const CHART_ROUTES = ["#6ee7a0", "#f6a45a"];
const QUANTITY = { p: { label: "Pressure", unit: "kPa" }, t: { label: "Temperature", unit: "K" } };
const WATER_QUANTITY = { p: { label: modeLabel("pressure", true), unit: modeUnit("pressure", true) }, t: QUANTITY.t };
const quantity = (metric, liquid) => liquid && metric === "p" ? WATER_QUANTITY.p : QUANTITY[metric];

function bindChartCanvas(canvas, draw) {
	const ctx = canvas.getContext("2d", { willReadFrequently: true });
	const paint = () => {
		const w = canvas.clientWidth, h = canvas.clientHeight, dpr = devicePixelRatio;
		if (!w || !h) return;
		const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
		if (canvas.width !== pw) canvas.width = pw;
		if (canvas.height !== ph) canvas.height = ph;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, w, h);
		draw(ctx, w, h);
	};
	const resize = new ResizeObserver(paint);
	resize.observe(canvas);
	run.on("hud", paint);
	run.on("change", paint);
	return paint;
}

function setupInsights() {
	let metric = "p";

	const cardHistory = $("card-history");
	const cardRoutes = $("card-routes");
	const metricP = $("metric-p");
	const metricT = $("metric-t");
	const histCanvas = $("history-canvas");
	const histRouteEls = [$("hist-route-0"), $("hist-route-1")];
	const histMean = $("hist-mean");
	const histMeanText = $("hist-mean-text");
	const histBand = $("hist-band");
	const histPin = $("hist-pin");
	const histPinText = $("hist-pin-text");
	const pinBtn = $("btn-pin");

	const routesTitle = $("routes-title");
	const routesColMean = $("routes-col-mean");
	const routesCanvas = $("routes-canvas");
	const routesBody = $("routes-body");

	const perfFps = $("perf-fps");
	const perfCanvas = $("perf-canvas");
	const perfRate = $("perf-rate");
	const perfReach = $("perf-reach");
	const perfSolver = $("perf-solver");
	const perfDraw = $("perf-draw");
	const perfStep = $("perf-step");
	const perfUpdates = $("perf-updates");

	const paintHistory = bindChartCanvas(histCanvas, (ctx, w, h) => {
		const base = metric === "p" ? 0 : HISTORY.per, routes = run.routes;
		const lines = routes.length
			? routes.map((_, k) => ({ channel: base + HISTORY.route + k, color: CHART_ROUTES[k] }))
			: [{ channel: base + HISTORY.mean, color: CHART_MEAN }];
		if (run.pin) lines.push({ channel: base + HISTORY.pin, color: CHART_PIN, dash: [4, 3] });
		const band = routes.length ? null : [base + HISTORY.min, base + HISTORY.max];
		drawHistory(ctx, w, h, run.history, lines, band, fmt);
	});

	const paintRoutes = bindChartCanvas(routesCanvas, (ctx, w, h) => {
		if (!run.routes.length) return;
		drawProfiles(ctx, w, h, run.routes.map((r, k) => ({ values: r.profile(run.gas, metric), color: CHART_ROUTES[k] })), fmt);
	});

	bindChartCanvas(perfCanvas, (ctx, w, h) => {
		drawFrames(ctx, w, h, perf.recent(), PerfMeter.SIZE);
	});

	const routeRows = [];
	let builtRoutes = null;
	const syncRouteRows = () => {
		// Settings changes emit "change" constantly while dragging: rebuilding the table for the same routes would churn the DOM for nothing.
		if (builtRoutes === run.routes) return;
		builtRoutes = run.routes;
		const has = run.routes.length > 0;
		cardHistory.classList.toggle("card-wide", !has);
		cardRoutes.hidden = !has;
		routesBody.innerHTML = "";
		routeRows.length = 0;
		run.routes.forEach((r, k) => {
			const tr = document.createElement("tr");
			const tdName = document.createElement("td");
			tdName.className = "ink";
			tdName.innerHTML = `<span class="legend-item"><span class="swatch" style="border-color:${CHART_ROUTES[k]}"></span><span></span></span>`;
			setText(tdName.querySelector("span span:last-child"), r.route.name);
			const tdCells = document.createElement("td");
			setText(tdCells, String(r.route.path.length));
			const tdMean = document.createElement("td");
			tdMean.className = "ink";
			const tdSink = document.createElement("td");
			tdSink.className = "ink";
			tr.append(tdName, tdCells, tdMean, tdSink);
			routesBody.appendChild(tr);
			routeRows.push({ r, tdMean, tdSink });
		});
	};

	const updateChange = () => {
		const q = quantity(metric, run.gas.liquid);
		setText(metricP, modeLabel("pressure", run.gas.liquid));
		metricP.setAttribute("aria-pressed", String(metric === "p"));
		metricT.setAttribute("aria-pressed", String(metric === "t"));
		histCanvas.setAttribute("aria-label", `${q.label} since the start`);
		setText(routesTitle, `Along the routes: ${q.label.toLowerCase()}`);
		setText(routesColMean, `mean ${q.unit}`);
		setText(pinBtn, run.pinning ? "Now press a view" : "Pin a cell");
		pinBtn.setAttribute("aria-pressed", String(run.pinning));
		const hasRoutes = run.routes.length > 0;
		histMean.hidden = hasRoutes;
		histBand.hidden = hasRoutes;
		histPin.hidden = !run.pin;
		histRouteEls.forEach((el, k) => {
			el.hidden = k >= run.routes.length;
			if (k < run.routes.length) setText(el.querySelector(".legend-name"), run.routes[k].route.name);
		});
		syncRouteRows();
	};

	const updateHud = () => {
		const g = run.gas, q = quantity(metric, g.liquid);
		const pin = run.pinCell();
		const mean = metric === "p" ? g.pMean : g.tMean;
		const pinned = pin === null ? NaN : metric === "p" ? (g.liquid ? g.p[pin] : R * g.U[pin]) : g.liquid || g.n[pin] > 0 ? g.T[pin] : NaN;
		setText(histMeanText, `mean ${fmt(mean)} ${q.unit}`);
		setText(histPinText, `pinned cell ${fmt(pinned)} ${q.unit}`);

		for (const { r, tdMean, tdSink } of routeRows) {
			setText(tdMean, fmt(metric === "p" ? r.p : r.t));
			setText(tdSink, r.rate > 0.005 ? `${fmt(r.rate)} ${g.liquid ? "cell vol/s" : "mol/s"} at ${fmt(r.arrival)} K` : "nothing yet");
		}

		const s = perf.summary();
		const slow = !!s && !run.paused && s.rate < 0.9 * run.speed;
		const reach = s && s.perTick > 0 ? 1000 / 60 / s.perTick : NaN;
		setText(perfFps, s ? `${s.fps.toFixed(0)} fps` : "");
		perfRate.className = slow ? "accent-warn" : "ink";
		setText(perfRate, run.paused ? "paused" : s ? `${s.rate.toFixed(2)}× of ×${run.speed}${slow ? ", held back" : ""}` : "—");
		setText(perfReach, reach > 0 ? ` · solver reaches ×${fmt(reach)}` : "");
		setText(perfSolver, s ? `${fmt(s.solver)} ms simulation` : "—");
		setText(perfDraw, s ? `${fmt(s.draw)} ms drawing` : "—");
		if (s && s.perTick > 0) {
			setText(perfStep, `${fmt(s.perTick)} ms, ${g.sub} substeps ·`);
			setText(perfUpdates, `${fmt(s.updates)} M cell updates/s`);
		} else {
			setText(perfStep, "—");
			setText(perfUpdates, "");
		}
	};

	metricP.addEventListener("click", () => {
		metric = "p";
		updateChange();
		updateHud();
		paintHistory();
		paintRoutes();
	});
	metricT.addEventListener("click", () => {
		metric = "t";
		updateChange();
		updateHud();
		paintHistory();
		paintRoutes();
	});
	pinBtn.addEventListener("click", () => run.setPinning(!run.pinning));

	updateChange();
	updateHud();
	run.on("change", updateChange);
	run.on("hud", updateHud);
}
