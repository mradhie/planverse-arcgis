const Export = (() => {
  function stamp() {
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
  }

  function projectName() {
    const el = document.getElementById('project-name');
    return (el && el.value.trim()) || 'PLANVERSE';
  }

  function baseName() {
    const safe = projectName().replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, '_');
    return `PLANVERSE_${safe}_${stamp()}`;
  }

  function collect() {
    const s = (typeof App !== 'undefined' && App.state) || {};
    return {
      project: s.aoi || null,
      user: s.user || {},
      dev: s.dev || null,
      state0: s.state0 || null,
      state1: s.state1 || null,
      constraints: s.constraints || null,
      ahp: s.ahp || null,
      state2: s.state2 || null,
      mcda: s.mcda || null,
      explain: s.explain || null,
      discovery: s.discovery || null,
    };
  }

  function fmt(v, unit) {
    if (v === null || v === undefined || v === '') return '—';
    return unit ? `${v} ${unit}` : String(v);
  }

  function infoRows(d) {
    const rows = [
      ['PLANVERSE AI — Analysis Report', ''],
      ['Generated', new Date().toLocaleString()],
      ['Project', projectName()],
      ['', ''],
      ['--- DEVELOPMENT AREA (AOI) ---', ''],
    ];
    if (d.project) {
      rows.push(
        ['Area', `${d.project.area_ha} ha`],
        ['Perimeter', `${(d.project.perimeter_m / 1000).toFixed(2)} km`],
        ['Centre (lat, lng)', `${d.project.centroid.lat.toFixed(6)}, ${d.project.centroid.lng.toFixed(6)}`],
        ['Vertices', (d.project.rings || []).reduce((a, r) => a + r.length - 1, 0)]
      );
    } else {
      rows.push(['Area', '—']);
    }
    rows.push(['', ''], ['--- ANALYSIS SCENARIO ---'], []);
    const dev = d.dev;
    if (dev) {
      rows.push(
        ['Project type', dev.project_type || '—'],
        ['Housing units', dev.housing_units ?? '—'],
        ['Occupancy (persons/unit)', dev.occupancy_rate ?? '—'],
        ['Building coverage', `${dev.building_coverage_pct ?? '—'} %`],
        ['Road coverage', `${dev.road_coverage_pct ?? '—'} %`],
        ['Parking coverage', `${dev.parking_coverage_pct ?? '—'} %`],
        ['Green area', `${dev.green_area_pct ?? '—'} %`],
        ['Energy per unit', `${dev.energy_kwh_unit_yr ?? '—'} kWh/yr`],
        ['Emission factor', `${dev.emission_factor ?? '—'} kgCO₂/kWh`],
        ['Stormwater measures', (dev.stormwater_measures || []).join(', ') || 'none'],
        ['Access improvements', dev.access_improvements ? 'yes' : 'no'],
        ['Preserve vegetation', dev.preserve_vegetation ? 'yes' : 'no']
      );
    }
    rows.push(['', ''], ['--- USER / DATA INPUTS ---']);
    if (d.user) {
      rows.push(
        ['Population density (observed)', d.user.population_density ? `${d.user.population_density} persons/km²` : 'auto (WorldPop 100 m, ArcGIS Living Atlas)'],
        ['Per-capita emissions', `${d.user.per_capita_emissions ?? 1.0} tCO₂e/person/yr`],
        ['Analysis buffer', `${d.user.buffer_m || 0} m`]
      );
    }
    const s0 = d.state0;
    if (s0) {
      rows.push(
        ['', ''],
        ['--- ANALYSIS AREA ---'],
        ['Analysis area', `${s0.analysis_area_ha ?? '—'} ha`],
        ['Analysis note', s0.analysis_note || '—'],
        ['Population source', (s0.population_detail && s0.population_detail.source) || '—'],
        ['Mean slope', s0.site ? `${s0.site.mean_slope_pct ?? '—'} %` : '—'],
        ['Mean elevation', s0.site ? `${s0.site.mean_elev_m ?? '—'} m` : '—'],
        ['Rainfall (design)', s0.site ? `${s0.site.rainfall_intensity_mmh ?? '—'} mm/h (I24 ${s0.site.rainfall_i24_mmh ?? '—'} mm/h)` : '—'],
        ['Runoff coefficient C', s0.site ? (s0.site.runoff_c_before ?? '—') : '—']
      );
    }
    return rows;
  }

  function indicatorRows(state0) {
    if (!state0 || !state0.indicators) return [['No STATE 0 data']];
    const rows = [['Indicator', 'Value', 'Unit', 'Condition', 'Source', 'Description', 'Confidence']];
    Object.entries(state0.indicators).forEach(([k, v]) => {
      rows.push([
        v.label || k,
        v.value === null || v.value === undefined ? '—' : v.value,
        v.unit || '',
        v.score || '',
        v.source || '',
        v.description || '',
        v.confidence === null || v.confidence === undefined ? '—' : v.confidence,
      ]);
    });
    return rows;
  }

  function compareRows(state1) {
    if (!state1 || !state1.compare) return [['No STATE 1 data']];
    const rows = [['Indicator', 'Before (context)', 'After (context)', 'Unit', 'Delta', 'Delta %', 'Impact', 'Before (AOI)', 'After (AOI)', 'Delta (AOI)']];
    Object.entries(state1.compare).forEach(([k, v]) => {
      rows.push([
        v.label || k,
        v.before === null || v.before === undefined ? '—' : v.before,
        v.after === null || v.after === undefined ? '—' : v.after,
        v.unit || '',
        v.delta === null || v.delta === undefined ? '—' : v.delta,
        v.delta_pct === null || v.delta_pct === undefined ? '—' : `${v.delta_pct}%`,
        v.impact || '',
        v.before_aoi === null || v.before_aoi === undefined ? '—' : v.before_aoi,
        v.after_aoi === null || v.after_aoi === undefined ? '—' : v.after_aoi,
        v.delta_aoi === null || v.delta_aoi === undefined ? '—' : v.delta_aoi,
      ]);
    });
    return rows;
  }

  function weightRows(ahp) {
    if (!ahp || !ahp.weights_pct) return [['No AHP weights']];
    const rows = [['Indicator', 'Weight %']];
    Object.entries(ahp.weights_pct).forEach(([k, w]) => rows.push([k, w]));
    return rows;
  }

  function scoreRows(mcda) {
    if (!mcda) return [['No MCDA data']];
    const p = mcda.planverse || {};
    const rows = [['Metric', 'Value']];
    rows.push(
      ['Current site suitability', fmt(p.current_site_suitability)],
      ['Predicted post-development sustainability', fmt(p.predicted_post_development_sustainability)],
      ['Optimized sustainability', fmt(p.optimized_sustainability)],
      ['Development impact', fmt(p.development_impact)],
      ['OVERALL PLANVERSE SCORE', fmt(p.overall_planverse_score, '/100')],
      ['Planning compliance', fmt(p.planning_compliance)]
    );
    if (mcda.mean_raw) {
      rows.push(['Raw mean — current', mcda.mean_raw.current ?? '—']);
      rows.push(['Raw mean — developed', mcda.mean_raw.developed ?? '—']);
      rows.push(['Raw mean — optimized', mcda.mean_raw.optimized ?? '—']);
    }
    rows.push(['', ''], ['Impact drivers (proposed)'], ['Indicator', 'Delta', 'Delta %', 'Unit', 'Weight %']);
    const drv = (p.impact_detail && p.impact_detail.proposed && p.impact_detail.proposed.drivers) || [];
    drv.forEach(d => {
      rows.push([
        d.indicator || '',
        d.delta ?? '—',
        d.delta_pct === null || d.delta_pct === undefined ? '—' : `${d.delta_pct}%`,
        d.unit || '',
        d.weight_pct ?? '—',
      ]);
    });
    return rows;
  }

  function optimizedRows(state2) {
    const rows = [['Indicator', 'Current', 'Proposed', 'AI Optimized']];
    if (state2 && state2.summary) {
      Object.entries(state2.summary).forEach(([k, v]) => {
        rows.push([k, v.current, v.proposed, v.optimized]);
      });
    } else {
      rows.push(['No STATE 2 data']);
    }
    return rows;
  }

  function recommendationRows(state2) {
    const rows = [['Indicator', 'Severity', 'Measures', 'Expected effect']];
    if (!state2 || !state2.recommendations || !state2.recommendations.length) {
      rows.push(['No recommendations']);
      return rows;
    }
    state2.recommendations.forEach(r => {
      rows.push([r.indicator || '', r.severity || '', (r.measures || []).join('; '), r.effect || '']);
    });
    return rows;
  }

  function constraintRows(cons) {
    const rows = [['Layer', 'Source', 'Overlap %', 'Type']];
    if (!cons || !cons.layers || !cons.layers.length) {
      rows.push(['No statutory layers overlap the AOI']);
      return rows;
    }
    cons.layers.forEach(l => rows.push([l.name || '', l.source || '', l.overlap_pct ?? '—', l.type || '']));
    return rows;
  }

  function explainRows(expl) {
    const rows = [['Section', 'Content']];
    if (!expl) {
      rows.push(['No explanation data']);
      return rows;
    }
    rows.push(['Why this score', expl.why_score || '—']);
    if (expl.context) rows.push(['Context', expl.context]);
    (expl.top_issues || []).forEach((t, i) => rows.push([`Top issue ${i + 1}`, t]));
    Object.entries(expl.indicator_explanations || {}).forEach(([k, e]) => {
      rows.push([`Explanation — ${e.indicator || k} (${e.weight_pct ?? '—'}%)`, e.explanation || '']);
    });
    return rows;
  }

  function calculationRows(d) {
    const rows = [];
    const mcda = d.mcda;
    const ahp = d.ahp;
    const state1 = d.state1;
    const state0 = d.state0;
    const dev = d.dev;
    const s0ind = (state0 && state0.indicators) || {};
    const cmp = (state1 && state1.compare) || {};
    const p = (mcda && mcda.planverse) || {};

    // ============================================================
    // STEP 1: STATE 0 — CURRENT CONDITION
    // ============================================================
    rows.push(['═══════════════════════════════════════════════════════════', '']);
    rows.push(['STEP 1: STATE 0 — CURRENT CONDITION (9 INDICATORS)', '']);
    rows.push(['═══════════════════════════════════════════════════════════', '']);
    rows.push(['', '']);
    rows.push(['Each indicator is measured from live open data sources over', '']);
    rows.push(['the AOI (+ optional analysis buffer zone).', '']);
    rows.push(['', '']);

    const indOrder = ['population','green','impervious','uhi','runoff','transit','food','carbon','traffic'];
    const indLabels = { population:'Population Density', green:'Green Coverage', impervious:'Impervious Surface', uhi:'UHI / Heat', runoff:'Peak Runoff', transit:'Transit Coverage', food:'Food Security', carbon:'Operational Carbon', traffic:'Traffic / Congestion' };
    rows.push(['Indicator', 'Value', 'Unit', 'Condition', 'Source']);
    indOrder.forEach(k => {
      const v = s0ind[k] || {};
      rows.push([indLabels[k], v.value ?? '—', v.unit || '', v.score || '', v.source || '']);
    });
    rows.push(['', '']);

    if (state0 && state0.site) {
      rows.push(['--- SITE PARAMETERS ---', '']);
      rows.push(['Analysis area', `${state0.analysis_area_ha ?? '—'} ha`]);
      rows.push(['Mean slope', `${state0.site.mean_slope_pct ?? '—'} %`]);
      rows.push(['Mean elevation', `${state0.site.mean_elev_m ?? '—'} m`]);
      rows.push(['Water cover', `${state0.site.water_pct ?? '—'} %`]);
      rows.push(['Agriculture cover', `${state0.site.ag_pct ?? '—'} %`]);
      rows.push(['Tree cover', `${state0.site.tree_pct ?? '—'} %`]);
      rows.push(['Runoff coefficient C', `${state0.site.runoff_c_before ?? '—'}`]);
      rows.push(['Rainfall intensity', `${state0.site.rainfall_intensity_mmh ?? '—'} mm/h`]);
      rows.push(['I24 (24h)', `${state0.site.rainfall_i24_mmh ?? '—'} mm/h`]);
      rows.push(['', '']);
    }

    // ============================================================
    // STEP 2: STATE 1 — PREDICTED DEVELOPMENT IMPACT
    // ============================================================
    rows.push(['═══════════════════════════════════════════════════════════', '']);
    rows.push(['STEP 2: STATE 1 — PREDICTED DEVELOPMENT IMPACT', '']);
    rows.push(['═══════════════════════════════════════════════════════════', '']);
    rows.push(['', '']);
    rows.push(['Development parameters are applied on top of STATE 0 cells.', '']);
    rows.push(['The predict engine selects cells by imperviousness + centrality,', '']);
    rows.push(['then reclassifies them to Building / Road / Green.', '']);
    rows.push(['', '']);

    if (dev) {
      rows.push(['--- DEVELOPMENT PARAMETERS ---', '']);
      rows.push(['Project type', dev.project_type || '—']);
      rows.push(['Housing units', `${dev.housing_units ?? '—'}`]);
      rows.push(['Occupancy rate', `${dev.occupancy_rate ?? '—'} persons/unit`]);
      rows.push(['Building coverage', `${dev.building_coverage_pct ?? '—'} %`]);
      rows.push(['Road coverage', `${dev.road_coverage_pct ?? '—'} %`]);
      rows.push(['Parking coverage', `${dev.parking_coverage_pct ?? '—'} %`]);
      rows.push(['Green area', `${dev.green_area_pct ?? '—'} %`]);
      rows.push(['Total footprint', `${((dev.building_coverage_pct||0)+(dev.road_coverage_pct||0)+(dev.parking_coverage_pct||0)+(dev.green_area_pct||0)).toFixed(1)} %`]);
      rows.push(['Stormwater measures', (dev.stormwater_measures||[]).join(', ') || 'none']);
      rows.push(['Access improvements', dev.access_improvements ? 'yes' : 'no']);
      rows.push(['Preserve vegetation', dev.preserve_vegetation ? 'yes' : 'no']);
      rows.push(['', '']);
    }

    rows.push(['--- BEFORE / AFTER COMPARISON (DENGAN SUMBER) ---', '']);
    rows.push(['Indicator', 'Before', 'After', 'Unit', 'Delta', 'Delta %', 'Impact', 'Sumber Before', 'Sumber After', 'Cara Kira Delta']);
    const srcDesc = {
      population: { before: 'WorldPop / user input × analysis area', after: 'Before + (units × occupancy × absFactor)', delta: 'After - Before (context)' },
      green: { before: 'Esri Land Cover green cells / total cells × 100', after: 'After green cells / total cells × 100', delta: 'After - Before (pp)' },
      impervious: { before: 'Esri Land Cover built cells / total cells × 100', after: 'After built cells / total cells × 100', delta: 'After - Before (pp)' },
      uhi: { before: 'Open-Meteo ERA5 temperature differential', after: 'Before + Δimp×0.016 + max(0,-Δgreen)×0.010', delta: 'After - Before (°C)' },
      runoff: { before: 'Rational method Q=C×I×A/3.6', after: 'Before × (C_after/C_before) × mitigation', delta: 'After - Before (m³/s)' },
      transit: { before: 'OSM bus/rail stops within 500m / area × 100', after: 'Before + 8 (if access_improvements)', delta: 'After - Before (pp)' },
      food: { before: 'Esri Land Cover agriculture cells / total × 100', after: 'After agriculture cells / total × 100', delta: 'After - Before (%)' },
      carbon: { before: 'Population × per_capita_emissions', after: 'Before + units × energy × emission_factor / 1000', delta: 'After - Before (tCO₂e/yr)' },
      traffic: { before: 'Expert class score (TRAFFIC_SCORE)', after: 'Before - pop_added/6000×1.2 + access_improvements', delta: 'After - Before (score /5)' },
    };
    Object.entries(cmp).forEach(([k, v]) => {
      if (!v) return;
      const src = srcDesc[k] || {};
      rows.push([
        v.label || k,
        v.before ?? '—',
        v.after ?? '—',
        v.unit || '',
        v.delta ?? '—',
        v.delta_pct !== null && v.delta_pct !== undefined ? `${v.delta_pct}%` : '—',
        v.impact || '',
        src.before || '',
        src.after || '',
        src.delta || '',
      ]);
    });
    rows.push(['', '']);

    if (state1 && state1.params_applied) {
      const pa = state1.params_applied;
      rows.push(['--- PREDICTION DETAILS ---', '']);
      rows.push(['Density (DU/ha)', pa.density_du_ha ?? '—']);
      rows.push(['Stormwater mitigation factor', state1.stormwater_mitigation_factor ?? '—']);
      rows.push(['Food loss', `${state1.food_loss_ha ?? '—'} ha`]);
      rows.push(['', '']);
    }

    // ============================================================
    // STEP 3: AHP — SAATY PAIRWISE COMPARISON
    // ============================================================
    rows.push(['═══════════════════════════════════════════════════════════', '']);
    rows.push(['STEP 3: AHP — SAATY PAIRWISE COMPARISON (WEIGHTS)', '']);
    rows.push(['═══════════════════════════════════════════════════════════', '']);
    rows.push(['', '']);

    if (ahp) {
      rows.push(['Method', 'LLM-CA-AHP (Context-Aware Analytic Hierarchy Process)']);
      rows.push(['Scale', 'Saaty 1-9: 1=equal, 3=moderate, 5=strong, 7=very strong, 9=extreme']);
      rows.push(['LLM engine', ahp.llm ? (ahp.llm.used ? `${ahp.llm.engine} / ${ahp.llm.model}` : 'offline — deterministic rules') : '—']);
      rows.push(['', '']);

      // 3a. Importance scores
      rows.push(['--- 3a. IMPORTANCE SCORES (1-9 per indicator) ---', '']);
      rows.push(['These scores come from the LLM (or deterministic context engine).', '']);
      rows.push(['Higher score = more important for this specific site.', '']);
      rows.push(['', '']);
      if (ahp.reasons) {
        rows.push(['Indicator', 'Importance', 'Reasoning']);
        ahp.reasons.forEach(r => {
          rows.push([r.label || '', r.importance ?? '—', r.reasoning || '']);
        });
        rows.push(['', '']);
      }

      // 3b. Pairwise matrix
      rows.push(['--- 3b. PAIRWISE COMPARISON MATRIX ---', '']);
      rows.push(['a_ij = importance_i / importance_j, clipped to [1/9, 9]', '']);
      rows.push(['Diagonal = 1.0 (each indicator vs itself)', '']);
      rows.push(['', '']);
      if (ahp.matrix && ahp.labels) {
        const keys = ahp.indicators || Object.keys(ahp.labels);
        const header = [''].concat(keys.map(k => ahp.labels[k] || k));
        rows.push(header);
        ahp.matrix.forEach((row, i) => {
          const r = [ahp.labels[keys[i]] || keys[i]].concat(row.map(v => typeof v === 'number' ? v.toFixed(2) : v));
          rows.push(r);
        });
        rows.push(['', '']);
      }

      // 3c. Geometric mean → weights
      rows.push(['--- 3c. GEOMETRIC MEAN → PRIORITY VECTOR (WEIGHTS) ---', '']);
      rows.push(['For each row: geometric_mean = (Π a_ij) ^ (1/n)', '']);
      rows.push(['Weight_i = geometric_mean_i / Σ geometric_means', '']);
      rows.push(['', '']);
      rows.push(['Indicator', 'Weight (decimal)', 'Weight %']);
      if (ahp.priority_vector) {
        Object.entries(ahp.priority_vector).forEach(([k, w]) => {
          rows.push([ahp.labels[k] || k, typeof w === 'number' ? w.toFixed(4) : w, `${ahp.weights_pct[k] ?? '—'}%`]);
        });
      }
      rows.push(['', '']);

      // 3d. Consistency check
      rows.push(['--- 3d. CONSISTENCY VALIDATION ---', '']);
      rows.push(['λmax (lambda max)', ahp.lambda_max ?? '—']);
      rows.push(['CI = (λmax - n) / (n - 1)', ahp.ci ?? '—']);
      rows.push(['RI (Random Index, n=9)', ahp.ri ?? '—']);
      rows.push(['CR = CI / RI', ahp.cr ?? '—']);
      rows.push(['Threshold', 'CR ≤ 0.10']);
      rows.push(['Result', ahp.consistent ? 'CONSISTENT — CR ≤ 0.10' : 'INCONSISTENT — CR > 0.10, matrix rebuilt']);
      rows.push(['Verdict', ahp.verdict || '—']);
      rows.push(['', '']);

      // 3e. Top pairwise comparisons
      if (ahp.pairs && ahp.pairs.length) {
        rows.push(['--- 3e. TOP PAIRWISE COMPARISONS ---', '']);
        rows.push(['Indicator A', 'Indicator B', 'Saaty ratio', 'Interpretation']);
        ahp.pairs.slice(0, 10).forEach(p => {
          rows.push([p.a || '', p.b || '', typeof p.saaty === 'number' ? p.saaty.toFixed(2) : (p.saaty || '—'), p.interpretation || '']);
        });
        rows.push(['', '']);
      }
    }

    // ============================================================
    // STEP 4: MCDA — CELL-LEVEL SUITABILITY
    // ============================================================
    rows.push(['═══════════════════════════════════════════════════════════', '']);
    rows.push(['STEP 4: MCDA — CELL-LEVEL SUITABILITY (Σ Wi × Xi)', '']);
    rows.push(['═══════════════════════════════════════════════════════════', '']);
    rows.push(['', '']);
    rows.push(['Each grid cell gets a suitability score:', '']);
    rows.push(['  S_cell = Σ (Wi × Xi) × constraint_penalty', '']);
    rows.push(['', '']);
    rows.push(['Where:', '']);
    rows.push(['  Wi = AHP weight for indicator i (from Step 3)', '']);
    rows.push(['  Xi = normalized indicator value for this cell (0 to 1)', '']);
    rows.push(['  constraint_penalty = 0.35 if cell overlaps a statutory constraint, else 1.0', '']);
    rows.push(['', '']);

    rows.push(['--- 4a. Xi NORMALIZATION FUNCTIONS ---', '']);
    rows.push(['Each Xi is computed from the cell\'s land cover class, slope,', '']);
    rows.push(['transit distance, and site-level values.', '']);
    rows.push(['', '']);
    rows.push(['Indicator', 'Xi Formula', 'Inputs']);
    rows.push(['green', 'Xi = 0.25 + vegetation × 0.75', 'vegetation=1 if green class, 0 otherwise']);
    rows.push(['runoff', 'Xi = 1.0 - slope/28 - water×0.55 - impervious×0.30', 'slope=cell slope %, water/imp=binary from class']);
    rows.push(['impervious', 'Xi = 1.0 - impervious × 0.62', 'impervious=1 if built class, 0 otherwise']);
    rows.push(['uhi', 'Xi = 1.0 - heat × 0.45', 'heat=0.8 if built, 0.35 if green/water']);
    rows.push(['population', 'Xi = 0.35 + 0.45×(density/15000) + 0.15×imp + ctxBoost', 'density=site pop density, ctxBoost from context ring']);
    rows.push(['transit', 'Xi = clip(1 - transit_m/800, 0, 1) + ctxTransitBoost', 'transit_m=distance to nearest stop']);
    rows.push(['food', 'Xi = 1.0 - agriculture × 0.85', 'agriculture=1 if Agriculture class, 0 otherwise']);
    rows.push(['carbon', 'Xi = clip(1.0 - carbonSite/5000, 0.25, 1.0)', 'carbonSite=site total emissions tCO₂e/yr']);
    rows.push(['traffic', 'Xi = clip(trafficScore/5, 0, 1)', 'trafficScore=expert class 1-5 (5=best)']);
    rows.push(['', '']);

    if (mcda && mcda.mean_raw) {
      rows.push(['--- 4b. SUITABILITY RESULTS ---', '']);
      rows.push(['Mean suitability — current', mcda.mean_raw.current ?? '—']);
      rows.push(['Mean suitability — developed', mcda.mean_raw.developed ?? '—']);
      rows.push(['Mean suitability — optimized', mcda.mean_raw.optimized ?? '—']);
      rows.push(['', '']);
    }

    if (mcda && mcda.categories) {
      rows.push(['--- 4c. CELL DISTRIBUTION (CURRENT) ---', '']);
      rows.push(['Category', 'Count', 'Range']);
      const cats = mcda.categories;
      const ranges = { 'Highly Suitable': '≥ 0.75', 'Suitable': '0.60 – 0.74', 'Moderate': '0.45 – 0.59', 'Marginal': '0.30 – 0.44', 'Unsuitable': '< 0.30' };
      Object.entries(cats).forEach(([k, v]) => {
        rows.push([k, v, ranges[k] || '']);
      });
      rows.push(['', '']);
    }

    if (mcda && mcda.indicator_contribution) {
      rows.push(['--- 4d. INDICATOR CONTRIBUTION TO SUITABILITY ---', '']);
      rows.push(['Average Wi×Xi contribution per cell (higher = more influence).', '']);
      rows.push(['', '']);
      rows.push(['Indicator', 'Avg Contribution', 'Ranking']);
      let rank = 1;
      Object.entries(mcda.indicator_contribution).forEach(([k, v]) => {
        rows.push([ahp && ahp.labels ? (ahp.labels[k] || k) : k, typeof v === 'number' ? v.toFixed(4) : v, `#${rank++}`]);
      });
      rows.push(['', '']);
    }

    // ============================================================
    // STEP 5: PLANVERSE SCORE DERIVATION
    // ============================================================
    rows.push(['═══════════════════════════════════════════════════════════', '']);
    rows.push(['STEP 5: PLANVERSE SCORE — FINAL DERIVATION', '']);
    rows.push(['═══════════════════════════════════════════════════════════', '']);
    rows.push(['', '']);

    if (p && p.current_site_suitability !== undefined) {
      const cur = p.current_site_suitability;
      const impactPts = p.impact_detail ? p.impact_detail.proposed.points : 0;
      const devScore = p.predicted_post_development_sustainability;
      const optScore = p.optimized_sustainability;
      const compliance = p.planning_compliance;
      const overall = p.overall_planverse_score;

      rows.push(['--- 5a. CURRENT SITE SUITABILITY ---', '']);
      rows.push(['Formula', 'current = mean(all cell suitability scores) × 100']);
      rows.push(['Calculation', `mean of ${mcda && mcda.grid && mcda.grid.current ? mcda.grid.current.length : '?'} cells × 100`]);
      rows.push(['Result', `${cur} / 100`]);
      rows.push(['', '']);

      rows.push(['--- 5b. DEVELOPMENT IMPACT POINTS ---', '']);
      rows.push(['Formula', 'impact = Σ (Wi × clip(adverse_delta / τ, -1, 1)) × 34']);
      rows.push(['', '']);
      rows.push(['Penjelasan formula:', '']);
      rows.push(['1. Ambil delta (perubahan) dari STATE 1 compare untuk setiap indicator', '']);
      rows.push(['2. Tukar ke "adverse" direction — positif = lebih teruk', '']);
      rows.push(['3. Normalisasi dengan τ (threshold) → nilai antara -1 hingga +1', '']);
      rows.push(['4. Darab dengan weight (Wi) dari AHP', '']);
      rows.push(['5. Jumlah semua indicator → × 34 → clip ke [-25, +80]', '']);
      rows.push(['', '']);
      rows.push(['τ (tau) = threshold normalisasi. Nilai tau menentukan bila', '']);
      rows.push(['sesuatu indicator dianggap "fully adverse" (normalized = 1.0).', '']);
      rows.push(['Contoh: green τ=40 bermaksud 40 pp green loss = max impact.', '']);
      rows.push(['', '']);

      const tau = { population: 6000, green: 40, impervious: 45, uhi: 2.0, runoff: 50, transit: 50, food: 30, carbon: 150, traffic: 1.5 };
      const usePct = ['runoff', 'carbon'];

      rows.push(['--- τ (TAU) THRESHOLD VALUES & SEBAB ---', '']);
      rows.push(['Indicator', 'τ Value', 'Sebab / Justifikasi']);
      rows.push(['population', '6000', '6000 persons/km² = fully urban density, max impact']);
      rows.push(['green', '40', '40 pp green loss = major ecological damage']);
      rows.push(['impervious', '45', '45 pp impervious gain = full surface sealing']);
      rows.push(['uhi', '2.0', '2.0°C rise = significant heat stress']);
      rows.push(['runoff', '50', '50% runoff increase = major flood risk']);
      rows.push(['transit', '50', '50 pp transit loss = major accessibility drop']);
      rows.push(['food', '30', '30% agriculture loss = significant food security impact']);
      rows.push(['carbon', '150', '150% carbon rise = doubling+ of emissions']);
      rows.push(['traffic', '1.5', '1.5 point score drop = major congestion worsening']);
      rows.push(['', '']);

      if (ahp && ahp.weights_pct && Object.keys(cmp).length) {
        rows.push(['--- 5b-detail. PER-INDICATOR IMPACT BREAKDOWN (DENGAN SUMBER) ---', '']);
        rows.push(['Indicator', 'Before (AOI)', 'After (AOI)', 'Delta', 'Delta Source', 'Adverse', 'τ', 'Normalized', 'Weight %', 'Wi×Norm', 'Penjelasan']);
        let sumContrib = 0;

        const adverseDesc = {
          population: 'Bilangan orang bertambah → lebih banyak permintaan infrastruktur',
          green: 'Green coverage menurun → ekosistem & penyejukan berkurang',
          impervious: 'Permukaan bertambah → air tak meresap, banjir meningkat',
          uhi: 'Suhu naik → haba bandar lebih teruk',
          runoff: 'Air larian naik → risiko banjir meningkat',
          transit: 'Capaian transit menurun → kurang akses pengangkutan awam',
          food: 'Tanah pertanian hilang → keselamatan makanan terjejas',
          carbon: 'Emisi naik → lebih banyak pelepasan karbon',
          traffic: 'Skor trafik menurun → kesesakan bertambah teruk',
        };

        indOrder.forEach(k => {
          const v = cmp[k];
          if (!v || v.delta === null) return;

          // Determine raw delta source
          let rawDelta, deltaSource;
          if (usePct.includes(k)) {
            rawDelta = v.delta_pct_aoi ?? v.delta_pct ?? v.delta ?? 0;
            deltaSource = 'delta_pct_aoi (perubahan % dalam AOI)';
          } else {
            rawDelta = v.delta_aoi ?? v.delta ?? 0;
            deltaSource = 'delta_aoi (perubahan nilai dalam AOI)';
          }

          const isInverse = ['green', 'transit', 'food', 'traffic'].includes(k);
          const adverse = isInverse ? -rawDelta : rawDelta;
          const t = tau[k] || 1;
          const norm = Math.max(-1, Math.min(1, adverse / t));
          const w = (ahp.weights_pct[k] ?? 0) / 100;
          const contrib = w * norm;
          sumContrib += contrib;

          const before = v.before_aoi ?? v.before ?? '—';
          const after = v.after_aoi ?? v.after ?? '—';

          rows.push([
            indLabels[k] || k,
            typeof before === 'number' ? before.toFixed(1) : before,
            typeof after === 'number' ? after.toFixed(1) : after,
            rawDelta.toFixed(2),
            deltaSource,
            adverse.toFixed(2),
            t,
            norm.toFixed(4),
            (ahp.weights_pct[k] ?? 0).toFixed(1),
            contrib.toFixed(4),
            adverseDesc[k] || '',
          ]);
        });
        rows.push(['', '', '', '', '', '', '', '', '', '', '']);
        rows.push(['JUMLAH (weighted)', '', '', '', '', '', '', '', '', (sumContrib * 34).toFixed(1), '']);
        rows.push(['CLIPPED impact', '', '', '', '', '', '', '', '', `${impactPts} pts`, 'Dipotong ke [-25, +80]']);
        rows.push(['', '']);

        // Impact drivers detail
        const drv = (p.impact_detail && p.impact_detail.proposed && p.impact_detail.proposed.drivers) || [];
        if (drv.length) {
          rows.push(['--- 5b-drivers. TOP IMPACT DRIVERS (SUMBANGAN TERBESAR) ---', '']);
          rows.push(['Indicator', 'Delta', 'Delta %', 'Unit', 'Weight %', 'Sumbangan', 'Penjelasan']);
          drv.forEach(d => {
            const k2 = Object.keys(indLabels).find(key => indLabels[key] === d.indicator) || '';
            rows.push([
              d.indicator || '',
              d.delta ?? '—',
              d.delta_pct !== null && d.delta_pct !== undefined ? `${d.delta_pct}%` : '—',
              d.unit || '',
              d.weight_pct ?? '—',
              d.delta && d.weight_pct ? (Math.abs(d.delta * d.weight_pct / 100)).toFixed(4) : '—',
              adverseDesc[k2] || '',
            ]);
          });
          rows.push(['', '']);
        }
      }

      rows.push(['--- 5c. SCORE CHAIN (DENGAN PENERANGAN) ---', '']);
      rows.push(['Langkah', 'Kiraan', 'Penerangan']);
      rows.push(['Step 1', `Current = ${cur}`, 'Purata semua cell suitability × 100. Ini asas sebelum sebarang pembangunan.']);
      rows.push(['Step 2', `Impact = ${impactPts} pts`, `Jumlah semua (Wi × normalized_delta) × 34, kemudian dipotong ke [-25,+80]. Nilai negatif = pembangunan merosakkan.`, ]);
      rows.push(['Step 3', `Post-dev = ${cur} + (${impactPts}) = ${devScore}`, 'Skor selepas kesan pembangunan. Lebih rendah dari current = lebih teruk.']);
      rows.push(['Step 4', `Optimized = ${optScore}`, 'Skor selepas cadangan AI (mitigasi). +8 points untuk pemulihan.']);
      rows.push(['Step 5', `Compliance = ${compliance}`, compliance === 'FAIL' ? 'Gagal constraint — skor diketuk ke max 40.' : 'Lulus constraint — tiada penalti.']);
      if (compliance === 'FAIL') {
        rows.push(['Step 6', `Overall = min(${devScore}, 40) = ${overall}`, 'FAIL → skor ditutup pada 40.']);
      } else {
        rows.push(['Step 6', `Overall = ${overall}`, 'PASS → guna post-development score terus.']);
      }
      rows.push(['', '', '']);
      rows.push(['═══════════════════════════════════════════════════════════', '']);
      rows.push(['OVERALL PLANVERSE SCORE', `${overall} / 100`]);
      rows.push(['═══════════════════════════════════════════════════════════', '']);
    }

    // ============================================================
    // STEP 6: RUNOFF CALCULATION (Rational Method)
    // ============================================================
    if (state0 && state0.site) {
      rows.push(['', '']);
      rows.push(['═══════════════════════════════════════════════════════════', '']);
      rows.push(['STEP 6: RUNOFF — RATIONAL METHOD', '']);
      rows.push(['═══════════════════════════════════════════════════════════', '']);
      rows.push(['', '']);
      rows.push(['Formula', 'Q = C × I × A / 3.6']);
      rows.push(['Q', 'Peak runoff (m³/s)']);
      rows.push(['C', 'Weighted runoff coefficient (area-weighted by land cover)']);
      rows.push(['I', 'Rainfall intensity (mm/h) = I24 × MSMA_duration_factor']);
      rows.push(['A', 'Analysis area (km²)']);
      rows.push(['', '']);
      rows.push(['Coefficient C', state0.site.runoff_c_before ?? '—']);
      rows.push(['Intensity I', `${state0.site.rainfall_intensity_mmh ?? '—'} mm/h`]);
      rows.push(['I24', `${state0.site.rainfall_i24_mmh ?? '—'} mm/h`]);
      rows.push(['Area', `${state0.analysis_area_ha ?? '—'} ha = ${((state0.analysis_area_ha || 0)/100).toFixed(3)} km²`]);
      rows.push(['', '']);
      rows.push(['--- RUNOFF COEFFICIENTS PER CLASS ---', '']);
      const rc = { Building: 0.90, 'Road / Impervious': 0.85, 'Other Impervious': 0.85, 'Tree Canopy': 0.25, Vegetation: 0.30, 'Grass / Open': 0.35, Agriculture: 0.42, 'Bare Land': 0.55, Water: 1.00 };
      Object.entries(rc).forEach(([k, v]) => rows.push([`C (${k})`, v]));
    }

    // ============================================================
    // STEP 7: UHI CALCULATION
    // ============================================================
    if (cmp.uhi) {
      rows.push(['', '']);
      rows.push(['═══════════════════════════════════════════════════════════', '']);
      rows.push(['STEP 7: UHI — HEAT ISLAND ESTIMATION', '']);
      rows.push(['═══════════════════════════════════════════════════════════', '']);
      rows.push(['', '']);
      rows.push(['Formula', 'UHI_after = UHI_before + Δimpervious×0.016 + max(0, -Δgreen)×0.010']);
      rows.push(['UHI before', `${s0ind.uhi?.value ?? '—'} °C`]);
      rows.push(['Δ impervious (pp)', `${cmp.impervious?.delta ?? '—'}`]);
      rows.push(['Δ green (pp)', `${cmp.green?.delta ?? '—'}`]);
      rows.push(['UHI after', `${cmp.uhi.after ?? '—'} °C`]);
      rows.push(['UHI delta', `${cmp.uhi.delta ?? '—'} °C`]);
    }

    return rows;
  }

  function aoaToSheet(rows, widths) {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    if (widths) ws['!cols'] = widths.map(wch => ({ wch }));
    return ws;
  }

  function toExcel() {
    if (!window.XLSX) {
      alert('Excel library (SheetJS) not loaded — check assets/js/vendor/xlsx.full.min.js');
      return;
    }
    const d = collect();
    const wb = XLSX.utils.book_new();
    const w = (name, rows, widths) => {
      const ws = aoaToSheet(rows, widths);
      XLSX.utils.book_append_sheet(wb, ws, name);
    };
    w('Info', infoRows(d), [44, 90]);
    w('STATE 0 Indicators', indicatorRows(d.state0), [22, 12, 12, 12, 40, 50, 12]);
    w('STATE 1 Impact', compareRows(d.state1), [20, 11, 11, 9, 11, 11, 9, 11, 11, 11]);
    w('AHP Weights', weightRows(d.ahp), [22, 12]);
    w('MCDA Score', scoreRows(d.mcda), [44, 14, 14, 14, 14, 14]);
    w('STATE 2 Optimized', optimizedRows(d.state2), [22, 12, 12, 14]);
    w('Recommendations', recommendationRows(d.state2), [22, 12, 60, 40]);
    w('Constraints', constraintRows(d.constraints), [28, 20, 12, 12]);
    w('Explainable AI', explainRows(d.explain), [40, 90]);
    w('Calculations', calculationRows(d), [44, 90]);
    XLSX.writeFile(wb, baseName() + '.xlsx');
  }

  function toPdf() {
    if (!window.jspdf || typeof window.jspdf.jsPDF !== 'function') {
      alert('PDF library (jsPDF) not loaded — check assets/js/vendor/jspdf.umd.min.js');
      return;
    }
    const d = collect();
    const doc = new window.jspdf.jsPDF({ unit: 'pt', format: 'a4' });
    const W = doc.internal.pageSize.getWidth();
    const M = 40;

    const title = (t) => {
      const need = doc.lastAutoTable ? doc.lastAutoTable.finalY + 30 : 30;
      if (need > doc.internal.pageSize.getHeight() - 80) doc.addPage();
      const y = doc.lastAutoTable ? doc.lastAutoTable.finalY + 24 : 40;
      doc.setFontSize(13);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(6, 46, 26);
      doc.text(t, M, y);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(60, 60, 60);
    };

    const section = (heading, head, body, widths) => {
      if (!body || !body.length) return;
      title(heading);
      doc.autoTable({
        startY: (doc.lastAutoTable ? doc.lastAutoTable.finalY : 40) + 8,
        head: [head],
        body: body,
        theme: 'grid',
        margin: { left: M, right: M },
        styles: { fontSize: 8, cellPadding: 4, textColor: [40, 40, 40], valign: 'middle' },
        headStyles: { fillColor: [6, 46, 26], textColor: 255, fontStyle: 'bold' },
        alternateRowStyles: { fillColor: [242, 246, 243] },
        columnStyles: widths || {},
      });
    };

    const kv = (rows) => {
      const head = ['Field', 'Value'];
      const body = rows.filter(r => r && r[0] !== '').map(r => [r[0], String(r[1] ?? '—')]);
      return { head, body, widths: { 0: { cellWidth: 180 }, 1: { cellWidth: 330 } } };
    };

    doc.setFontSize(18);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(6, 46, 26);
    doc.text('PLANVERSE AI — Analysis Report', M, 40);
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(90, 90, 90);
    doc.text(`Project: ${projectName()}   ·   Generated: ${new Date().toLocaleString()}`, M, 56);

    const info = kv(infoRows(d));
    section('1. PROJECT INFORMATION', info.head, info.body, info.widths);

    const inds = indicatorRows(d.state0);
    section('2. STATE 0 — CURRENT CONDITION INDICATORS', inds[0], inds.slice(1));

    const cmp = compareRows(d.state1);
    section('3. STATE 1 — PREDICTED DEVELOPMENT IMPACT', cmp[0], cmp.slice(1));

    const wts = weightRows(d.ahp);
    section('4. AHP — AI WEIGHTS (context-aware)', wts[0], wts.slice(1));

    const scr = scoreRows(d.mcda);
    const scrHead = scr[0];
    const scrBody = scr.slice(1).map(r => r.length < 5 ? [r[0], r[1] ?? '—', '', '', ''] : r);
    section('5. MCDA — PLANVERSE SCORE & IMPACT DRIVERS', scrHead, scrBody);

    const opt = optimizedRows(d.state2);
    section('6. STATE 2 — CURRENT vs PROPOSED vs AI OPTIMIZED', opt[0], opt.slice(1));

    const rec = recommendationRows(d.state2);
    section('7. AI RECOMMENDATIONS', rec[0], rec.slice(1));

    const con = constraintRows(d.constraints);
    section('8. PLANNING CONSTRAINTS', con[0], con.slice(1));

    const exp = explainRows(d.explain);
    section('9. EXPLAINABLE AI — WHY THIS SCORE', exp[0], exp.slice(1));

    const calc = calculationRows(d);
    section('10. STEP-BY-STEP CALCULATION — SAATY AHP → MCDA → SCORE', calc[0], calc.slice(1));

    const pages = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i);
      doc.setFontSize(8);
      doc.setTextColor(140, 140, 140);
      doc.text(`PLANVERSE AI · ${projectName()} · page ${i}/${pages}`, M, doc.internal.pageSize.getHeight() - 20);
    }
    const blob = doc.output('blob');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = baseName() + '.pdf';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function nbsToPdf(nbs) {
    if (!window.jspdf || typeof window.jspdf.jsPDF !== 'function') {
      alert('PDF library (jsPDF) not loaded');
      return;
    }
    const doc = new window.jspdf.jsPDF({ unit: 'pt', format: 'a4' });
    const W = doc.internal.pageSize.getWidth();
    const M = 40;

    const title = (t) => {
      const need = doc.lastAutoTable ? doc.lastAutoTable.finalY + 30 : 30;
      if (need > doc.internal.pageSize.getHeight() - 80) doc.addPage();
      const y = doc.lastAutoTable ? doc.lastAutoTable.finalY + 24 : 40;
      doc.setFontSize(13);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(6, 46, 26);
      doc.text(t, M, y);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(60, 60, 60);
    };

    const section = (heading, head, body, widths) => {
      if (!body || !body.length) return;
      title(heading);
      doc.autoTable({
        startY: (doc.lastAutoTable ? doc.lastAutoTable.finalY : 40) + 8,
        head: [head],
        body: body,
        theme: 'grid',
        margin: { left: M, right: M },
        styles: { fontSize: 8, cellPadding: 4, textColor: [40, 40, 40], valign: 'middle' },
        headStyles: { fillColor: [6, 46, 26], textColor: 255, fontStyle: 'bold' },
        alternateRowStyles: { fillColor: [242, 246, 243] },
        columnStyles: widths || {},
      });
    };

    // Title
    doc.setFontSize(18);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(6, 46, 26);
    doc.text('Nature-Based Solutions (NBS) Report', M, 40);
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(90, 90, 90);
    doc.text(`Project: ${projectName()}   |   Generated: ${new Date().toLocaleString()}`, M, 56);

    const p = nbs.planting_plan || {};
    const cs = nbs.carbon_storage || {};
    const method = nbs.method || {};
    const zones = nbs.planting_zones || {};

    // 1. Carbon Storage Potential summary
    section('1. CARBON STORAGE POTENTIAL', ['Metric', 'Value'], [
      ['Total trees recommended', cs.total_trees || 0],
      ['Total above-ground biomass (AGB)', (cs.total_agb_kg / 1000).toFixed(2) + ' t'],
      ['Total carbon storage potential', cs.total_carbon_t + ' tC'],
      ['Average carbon per tree', cs.avg_carbon_kg_per_tree + ' kgC/tree'],
      ['', 'Storage at maturity — NOT an annual rate'],
    ]);

    // 2. Species plan
    const treeRows = (cs.per_species || []).map(s => [
      s.common_name, s.scientific_name, s.size_class, s.road_distance_m + ' m',
      s.wood_density_g_cm3, s.count, s.carbon_kg_per_tree + ' kgC', s.carbon_t_total + ' tC'
    ]);
    section('2. RECOMMENDED SPECIES (wood_density.txt)', ['Nama', 'Species', 'Saiz', 'Jarak JLN', 'Wood density (g/cm³)', 'Pokok', 'Carbon/pokok', 'Carbon jumlah'], treeRows);

    // 3. Planting zones
    section('3. AVAILABLE PLANTING AREA', ['Zone', 'Cells', 'Area (ha)'], [
      ['Grass / Open', zones.grass_open_cells || 0, ((zones.grass_open_cells || 0) * 25 / 10000).toFixed(2)],
      ['Bare Land', zones.bare_land_cells || 0, ((zones.bare_land_cells || 0) * 25 / 10000).toFixed(2)],
      ['Agriculture', zones.agriculture_cells || 0, ((zones.agriculture_cells || 0) * 25 / 10000).toFixed(2)],
      ['Total plantable', zones.plantable_cells || 0, zones.plantable_area_ha || 0],
    ]);

    // 4. Method
    const sizeRows = Object.entries(method.size_assumptions || {}).map(([k, v]) => [
      k, 'DBH ' + v.maturity_dbh_cm + ' cm · H ' + v.maturity_height_m + ' m'
    ]);
    section('4. CALCULATION METHOD (Chave et al. 2014)', ['Item', 'Detail'], [
      ['Formula', method.biomass || 'AGB = 0.0673 * (rho * D^2 * H)^0.976'],
      ['Carbon fraction (IPCC)', method.carbon_fraction || 0.47],
      ['Note', method.note || ''],
      ...sizeRows,
    ]);

    // 5. Data Sources
    const sources = nbs.data_sources || {};
    section('5. DATA SOURCES', ['Type', 'Reference'], [
      ['Species & wood density', sources.wood_density || 'Zanne et al., 2015 (wood_density.txt)'],
      ['Biomass allometry', sources.biomass_allometry || 'Chave et al., 2014'],
      ['Carbon fraction', sources.carbon_fraction || 'IPCC Guidelines'],
    ]);

    // Footer
    const pages = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i);
      doc.setFontSize(8);
      doc.setTextColor(140, 140, 140);
      doc.text(`PLANVERSE AI NBS Report · ${projectName()} · page ${i}/${pages}`, M, doc.internal.pageSize.getHeight() - 20);
    }

    const blob = doc.output('blob');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = baseName() + '_NBS.pdf';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  return { toExcel, toPdf, nbsToPdf, collect };
})();