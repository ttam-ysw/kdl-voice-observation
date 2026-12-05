const demo = (() => {
  const storageKey = "kdl-sports-growth-teacher-demo-v1";
  const keys = ["primary", "junior"];
  const collections = ["records", "feedback", "clips", "fitness", "interviews", "roles"];
  const evidenceCollections = ["records", "clips", "interviews", "roles", "fitness"];
  const outcomes = ["done", "notDone", "notReached", "badFrame", "absent", "unobserved"];
  let canPersist = false;
  let fallbackSerial = 0;

  function emptyCohort() {
    return {
      task: null,
      lesson: null,
      records: [],
      feedback: [],
      clips: [],
      fitness: [],
      interviews: [],
      roles: [],
      reviewed: [],
      links: [],
      scores: {}
    };
  }

  function emptyState() {
    return Object.fromEntries(keys.map(key => [key, emptyCohort()]));
  }

  function isObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function load() {
    const result = emptyState();
    let raw;
    try {
      raw = globalThis.localStorage.getItem(storageKey);
      canPersist = true;
    } catch {
      return result;
    }

    if (raw === null) return result;
    let saved;
    try {
      saved = JSON.parse(raw);
    } catch {
      return result;
    }
    if (!isObject(saved)) return result;

    for (const key of keys) {
      const value = saved[key];
      if (!isObject(value)) continue;
      const target = result[key];
      for (const name of ["task", "lesson"]) {
        if (isObject(value[name])) target[name] = value[name];
      }
      for (const name of collections) {
        if (Array.isArray(value[name])) {
          target[name] = value[name].filter(entry => isObject(entry) && typeof entry.id === "string");
        }
      }
      for (const name of ["reviewed", "links"]) {
        if (Array.isArray(value[name])) target[name] = value[name];
      }
      if (isObject(value.scores)) target.scores = value.scores;
    }
    return result;
  }

  let state = load();

  function cohort(key) {
    if (!keys.includes(key)) throw new RangeError("未知演示班级");
    return state[key];
  }

  function save() {
    try {
      globalThis.localStorage.setItem(storageKey, JSON.stringify(state));
      canPersist = true;
    } catch {
      canPersist = false;
    }
    return canPersist;
  }

  function persistent() {
    return canPersist;
  }

  function reset() {
    state = emptyState();
    try {
      globalThis.localStorage.removeItem(storageKey);
      canPersist = true;
    } catch {
      canPersist = false;
    }
    return canPersist;
  }

  function resetCohort(key) {
    cohort(key);
    state[key] = emptyCohort();
    return save();
  }

  function nextId(collection) {
    const randomId = globalThis.crypto?.randomUUID?.();
    if (randomId) return collection + "-" + randomId;
    fallbackSerial += 1;
    return collection + "-" + Date.now().toString(36) + "-" + fallbackSerial.toString(36)
      + "-" + Math.random().toString(36).slice(2, 10);
  }

  function add(key, collection, entry) {
    if (!collections.includes(collection)) throw new RangeError("未知演示记录类型");
    if (!isObject(entry)) throw new TypeError("演示记录须为对象");
    const item = { ...entry, id: nextId(collection), createdAt: new Date().toISOString() };
    cohort(key)[collection].push(item);
    save();
    return item;
  }

  function record(key, id) {
    const data = cohort(key);
    for (const name of evidenceCollections) {
      const item = data[name].find(entry => entry.id === id);
      if (item) return item;
    }
    return undefined;
  }

  function review(key, id) {
    if (typeof id !== "string" || id.length === 0) return false;
    const data = cohort(key);
    const item = record(key, id);
    if (!data.reviewed.includes(id)) data.reviewed.push(id);
    if (item) item.status = "confirmed";
    return save();
  }

  function isReviewed(key, id) {
    return cohort(key).reviewed.includes(id) || record(key, id)?.status === "confirmed";
  }

  function coverage(key, baseline, belongsToFocus=()=>true) {
    const data = cohort(key);
    const { total, base, personStatus } = baseline;
    const counts = {
      total,
      valid: base[0],
      done: base[1],
      notDone: base[2],
      notReached: base[3],
      badFrame: base[4],
      absent: base[5],
      unobserved: 0
    };

    if (data.lesson && data.lesson.status !== "active" && data.lesson.status !== "done") {
      return counts;
    }
    const currentLessonId = data.lesson?.id;
    const latest = new Map();
    for (const item of data.records) {
      if (item.mode !== "planned" || !belongsToFocus(item) || !Number.isInteger(item.person)
          || item.person < 0 || item.person >= personStatus.length
          || !outcomes.includes(item.outcome)
          || (currentLessonId && item.lessonId !== currentLessonId)
          || (item.status !== "confirmed" && !data.reviewed.includes(item.id))) {
        continue;
      }
      latest.set(item.person, item.outcome);
    }
    for (const [person, outcome] of latest) {
      const prior = personStatus[person];
      if (!outcomes.includes(prior) || prior === outcome) continue;
      counts[prior] -= 1;
      counts[outcome] += 1;
    }
    counts.valid = counts.done + counts.notDone;
    return counts;
  }

  function refresh(){
    const next=load();
    if(JSON.stringify(next)===JSON.stringify(state))return false;
    state=next;
    return true;
  }
  return { cohort, save, persistent, reset, resetCohort, add, record, review, isReviewed, coverage, refresh };
})();
