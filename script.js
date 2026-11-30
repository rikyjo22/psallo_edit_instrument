(() => {
  'use strict';

  const API_URL = 'https://script.google.com/macros/s/AKfycbz3aMkgQWSpfnkuMoViwicrNYJ69OQuTbNGcWosrT7j5_shw6BvhoV6KM3RibjjRMc_YQ/exec';
  const CACHE_KEY = 'instrument-editor:songs:v1';
  const INSTRUMENT_CACHE_KEY = 'instrument-editor:instruments:v1';
  const PAGE_SIZE = 70;
  const list = document.getElementById('song-list');
  const status = document.getElementById('list-status');
  const search = document.getElementById('song-search');
  const category = document.getElementById('category-filter');
  const sort = document.getElementById('sort-filter');
  const instrumentFilter = document.getElementById('instrument-filter');
  const dialog = document.getElementById('instrument-dialog');
  const rows = document.getElementById('instrument-rows');
  const form = document.getElementById('instrument-form');
  const formStatus = document.getElementById('form-status');
  const scoreDialog = document.getElementById('score-preview-dialog');
  const scoreTabs = document.getElementById('score-instrument-tabs');
  const scoreContent = document.getElementById('score-preview-content');
  const scorePageStatus = document.getElementById('score-page-status');
  const inlinePreview = document.getElementById('instrument-inline-preview');
  const inlinePreviewImage = document.getElementById('instrument-inline-preview-image');
  let songs = [];
  let currentSong = null;
  let visibleSongs = [];
  let renderedCount = 0;
  let callbackCounter = 0;
  let loading = false;
  let availableInstruments = [];
  let instrumentsLoaded = false;
  let instrumentLoadFailed = false;
  let pendingInstrumentFilterOptions = null;
  let songSearchIndex = new WeakMap();
  let activeScoreSong = null;
  let activeScoreInstrument = '';
  let activeScorePage = 0;
  let recentlyUpdatedSongId = '';
  let updateHighlightTimer = 0;

  function normalize(value) {
    return String(value || '').toLocaleLowerCase('id').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  function compactBookNumberSpacing(value) {
    return String(value || '').replace(/\b([a-z]{1,4})\s+(\d+)\b/gi, '$1$2');
  }

  function matchesSearchText(text, query) {
    if (!query || text.includes(query)) return true;
    return compactBookNumberSpacing(text).includes(compactBookNumberSpacing(query));
  }

  function isBookNumberSearchQuery(query) {
    return /^(?:PS|NR|SP|ZR|KMR|SM|OTH)\s*\d+$/i.test(String(query || '').trim());
  }

  function instrumentNames(song) {
    const names = Object.keys(song.images && typeof song.images === 'object' ? song.images : {});
    return ['Partitur', ...names.filter((name) => normalize(name) !== 'partitur')];
  }

  function listedInstrumentNames(song) {
    const images = song.images && typeof song.images === 'object' ? song.images : {};
    return Object.entries(images)
      .filter(([, files]) => Array.isArray(files) ? files.length > 0 : Boolean(files))
      .map(([name]) => name);
  }

  function rebuildSongSearchIndex() {
    songSearchIndex = new WeakMap();
    const selectedInstrument = instrumentFilter.value;
    const instrumentOptions = new Map();
    // Include the spreadsheet's instrument catalog as well as instruments
    // already attached to songs, so catalog entries remain selectable.
    [...availableInstruments, ...songs.flatMap(instrumentNames)].forEach((name) => {
      const key = normalize(name);
      if (key && !instrumentOptions.has(key)) instrumentOptions.set(key, name);
    });
    songs.forEach((song) => {
      const searchableFields = [
        song.category, song.number, song.title, song.key, song.genre,
        song.songCreator, song.dateCreate, song.tempo, song.contentHtml,
        instrumentNames(song).join(' ')
      ];
      songSearchIndex.set(song, normalize(searchableFields.join(' ')));
    });
    const options = [...instrumentOptions.values()].map((name) => new Option(name, name));
    if (document.activeElement === instrumentFilter) {
      pendingInstrumentFilterOptions = options;
      return;
    }
    instrumentFilter.replaceChildren(new Option('Semua', 'ALL'), ...options);
    if ([...instrumentFilter.options].some((option) => option.value === selectedInstrument)) instrumentFilter.value = selectedInstrument;
  }

  function renderList(reset = true) {
    if (reset) {
      list.replaceChildren();
      renderedCount = 0;
      list.scrollTop = 0;
    }
    const query = normalize(search.value.trim());
    const filtered = songs.filter((song) => {
      if (category.value !== 'ALL' && song.category !== category.value) return false;
      if (instrumentFilter.value !== 'ALL' && !listedInstrumentNames(song).some((name) => normalize(name) === normalize(instrumentFilter.value))) return false;
      return matchesSearchText(songSearchIndex.get(song) || '', query);
    });
    const collator = new Intl.Collator('id', { numeric: true, sensitivity: 'base' });
    if (sort.value === 'NUMBER_ASC') filtered.sort((a, b) => collator.compare(a.number || '', b.number || ''));
    else if (sort.value === 'NUMBER_DESC') filtered.sort((a, b) => collator.compare(b.number || '', a.number || ''));
    else if (sort.value === 'TITLE_ASC') filtered.sort((a, b) => collator.compare(a.title || '', b.title || ''));
    else if (sort.value === 'TITLE_DESC') filtered.sort((a, b) => collator.compare(b.title || '', a.title || ''));
    else if (sort.value === 'LAST_UPDATE') filtered.sort((a, b) => {
      const firstUpdate = Date.parse(a.updatedAt || '') || 0;
      const secondUpdate = Date.parse(b.updatedAt || '') || 0;
      return secondUpdate - firstUpdate;
    });
    visibleSongs = filtered;

    if (!visibleSongs.length) {
      const empty = document.createElement('div');
      empty.className = 'manager-empty';
      empty.textContent = songs.length ? 'Tidak ada lagu yang cocok.' : 'Database lagu kosong.';
      list.append(empty);
      status.textContent = '0 Lagu ditemukan.';
      return;
    }
    const fragment = document.createDocumentFragment();
    const end = Math.min(renderedCount + PAGE_SIZE, visibleSongs.length);
    for (let index = renderedCount; index < end; index += 1) {
      const song = visibleSongs[index];
      const row = document.createElement('article');
      row.className = 'manager-song-row';
      row.dataset.songId = String(song.id || '');
      const info = document.createElement('button');
      info.type = 'button';
      info.className = 'manager-song-info manager-song-preview-button';
      info.dataset.action = 'preview';
      info.dataset.songId = String(song.id || '');
      const title = document.createElement('p');
      title.className = 'manager-song-title';
      title.textContent = `${song.category || ''} ${song.number || ''} · ${song.title || ''}`;
      if (String(song.id) === recentlyUpdatedSongId) {
        row.classList.add('manager-song-just-added');
        const badge = document.createElement('span');
        badge.className = 'manager-new-song-badge';
        badge.textContent = 'Data berhasil di-update';
        title.append(' ', badge);
      }
      const meta = document.createElement('p');
      meta.className = 'manager-song-meta';
      meta.textContent = listedInstrumentNames(song).join(' · ');
      info.append(title, meta);
      const actions = document.createElement('div');
      actions.className = 'manager-song-actions';
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'manager-edit-button';
      edit.dataset.action = 'edit';
      edit.dataset.songId = String(song.id || '');
      edit.textContent = 'Edit';
      actions.append(edit);
      row.append(info, actions);
      fragment.append(row);
    }
    renderedCount = end;
    list.append(fragment);
    status.textContent = `${visibleSongs.length} Lagu ditemukan${renderedCount < visibleSongs.length ? ` · menampilkan ${renderedCount}` : ''}.`;
  }

  function loadSongs(force = false) {
    if (loading) return;
    loading = true;
    status.textContent = 'Memuat daftar lagu dari database…';
    const callbackName = `cb_${Date.now()}_${++callbackCounter}`;
    const script = document.createElement('script');
    let settled = false;
    const timer = window.setTimeout(() => finish(new Error('Waktu memuat daftar lagu habis.')), 25000);
    function finish(error, result) {
      if (settled) return;
      settled = true;
      loading = false;
      clearTimeout(timer);
      delete window.SongBookCallbacks[callbackName];
      script.remove();
      if (error || !result || !result.ok) {
        const reason = (error && error.message) || (result && result.error) || 'Periksa koneksi dan akses API.';
        status.textContent = songs.length ? `${songs.length} lagu tersimpan di cache · pembaruan gagal.` : `Daftar lagu gagal dimuat: ${reason}`;
        return;
      }
      songs = (Array.isArray(result.songs) ? result.songs : []).slice().reverse();
      rebuildSongSearchIndex();
      try { localStorage.setItem(CACHE_KEY, JSON.stringify(songs)); } catch (_) { /* storage can be unavailable */ }
      renderList();
    }
    window.SongBookCallbacks = window.SongBookCallbacks || {};
    window.SongBookCallbacks[callbackName] = (result) => finish(null, result);
    script.onerror = () => finish(new Error('Tidak dapat mengakses API daftar lagu.'));
    const url = new URL(API_URL);
    url.searchParams.set('action', 'songs');
    url.searchParams.set('callback', `SongBookCallbacks.${callbackName}`);
    if (force) url.searchParams.set('fresh', '1');
    document.head.append(script);
    script.src = url.toString();
  }

  function populateInstrumentSelect(select, selectedName = '') {
    const names = [...new Set([...availableInstruments, ...(selectedName ? [selectedName] : [])])]
      .filter((name) => normalize(name) !== 'partitur');
    select.replaceChildren(new Option('Pilih instrumen', ''));
    names.forEach((name) => select.add(new Option(name, name)));
    select.value = selectedName || '';
  }

  function updateInstrumentRow(row) {
    const isNew = !row.querySelector('.instrument-name').dataset.originalName;
    row.classList.toggle('is-new', isNew);
    const imageInput = row.querySelector('.instrument-image');
    imageInput.required = isNew;
    row.querySelector('.image-required-mark').hidden = !isNew;
    row.querySelector('.image-help').textContent = isNew ? 'Wajib pilih setidaknya satu gambar partitur.' : '';
  }

  function appendInstrument(name = '') {
    const node = document.getElementById('instrument-row-template').content.firstElementChild.cloneNode(true);
    const input = node.querySelector('.instrument-name');
    input.dataset.originalName = name;
    populateInstrumentSelect(input, name);
    updateInstrumentRow(node);
    const imageInput = node.querySelector('.instrument-image');
    const previews = node.querySelector('.instrument-existing-images');
    const clearSelectedPreviews = () => {
      (node._selectedPreviewUrls || []).forEach((url) => URL.revokeObjectURL(url));
      node._selectedPreviewUrls = [];
      previews.replaceChildren();
    };
    imageInput.addEventListener('change', () => {
      clearSelectedPreviews();
      [...imageInput.files].forEach((file, index) => {
        const url = URL.createObjectURL(file);
        node._selectedPreviewUrls.push(url);
        const preview = document.createElement('button');
        preview.type = 'button';
        preview.className = 'instrument-image-thumbnail';
        preview.setAttribute('aria-label', `Lihat gambar pilihan ${index + 1}`);
        preview.title = file.name;
        const image = document.createElement('img');
        image.alt = '';
        image.src = url;
        preview.append(image);
        preview.addEventListener('click', () => showInlineInstrumentPreview({ url }, input.value, index));
        previews.append(preview);
      });
    });
    node.querySelector('.remove-instrument').addEventListener('click', () => {
      clearSelectedPreviews();
      node.remove();
    });
    input.addEventListener('change', () => {
      if (instrumentsLoaded && !input.value) formStatus.textContent = 'Pilih nama instrumen dari daftar.';
    });
    const existingScoreFiles = name && currentSong?.images?.[name];
    if (Array.isArray(existingScoreFiles) && existingScoreFiles.length) {
      existingScoreFiles.forEach((file, index) => {
        if (!scoreImageCandidates(file).length) return;
        const preview = document.createElement('button');
        preview.type = 'button';
        preview.className = 'instrument-image-thumbnail';
        preview.setAttribute('aria-label', `Lihat gambar partitur ${name}, halaman ${index + 1}`);
        preview.title = `Lihat gambar ${name} ${index + 1}`;
        const image = document.createElement('img');
        image.alt = '';
        image.loading = 'lazy';
        setImageSourceWithFallback(image, file);
        preview.append(image);
        preview.addEventListener('click', () => showInlineInstrumentPreview(file, name, index));
        previews.append(preview);
      });
    }
    rows.append(node);
    if (!name) input.focus();
  }

  function loadInstrumentOptions() {
    return new Promise((resolve) => {
      const callbackName = `cb_${Date.now()}_${++callbackCounter}`;
      const script = document.createElement('script');
      let settled = false;
      const timer = setTimeout(() => finish(null), 10000);
      function finish(result) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        delete window.SongBookCallbacks[callbackName];
        script.remove();
        if (result && result.ok && Array.isArray(result.instruments)) {
          const updatedInstruments = result.instruments
            .filter((name) => typeof name === 'string' && normalize(name) !== 'partitur');
          const instrumentsChanged = JSON.stringify(updatedInstruments) !== JSON.stringify(availableInstruments);
          availableInstruments = updatedInstruments;
          instrumentsLoaded = true;
          instrumentLoadFailed = false;
          if (instrumentsChanged) {
            try { localStorage.setItem(INSTRUMENT_CACHE_KEY, JSON.stringify(availableInstruments)); } catch (_) { /* storage can be unavailable */ }
            rebuildSongSearchIndex();
          }
        } else {
          instrumentLoadFailed = true;
        }
        document.getElementById('instrument-options-status').textContent = instrumentsLoaded
          ? `${availableInstruments.length} pilihan instrumen tersedia.`
          : 'Daftar instrumen gagal dimuat; instrumen baru belum dapat ditambahkan.';
        rows.querySelectorAll('.instrument-name').forEach((select) => {
          const selectedName = select.value || select.dataset.originalName || '';
          populateInstrumentSelect(select, selectedName);
        });
        resolve(instrumentsLoaded);
      }
      window.SongBookCallbacks = window.SongBookCallbacks || {};
      window.SongBookCallbacks[callbackName] = finish;
      script.onerror = () => finish(null);
      const url = new URL(API_URL);
      url.searchParams.set('action', 'instruments');
      url.searchParams.set('callback', `SongBookCallbacks.${callbackName}`);
      url.searchParams.set('_refresh', String(Date.now()));
      script.src = url.toString();
      document.head.append(script);
    });
  }

  function openEditor(song) {
    currentSong = song;
    rows.replaceChildren();
    inlinePreview.hidden = true;
    inlinePreviewImage.removeAttribute('src');
    inlinePreviewImage.hidden = false;
    inlinePreview.querySelector('.preview-error')?.remove();
    const names = instrumentNames(song);
    const protectedRow = document.createElement('div');
    protectedRow.className = 'instrument-row is-protected';
    const protectedLabel = document.createElement('label');
    protectedLabel.className = 'field instrument-name-field';
    protectedLabel.innerHTML = '<span>Instrumen wajib</span><select disabled aria-label="Partitur"><option>Partitur</option></select>';
    protectedRow.append(protectedLabel);
    rows.append(protectedRow);
    names.slice(1).forEach(appendInstrument);
    document.getElementById('dialog-song-title').textContent = `${song.category || ''} ${song.number || ''} · ${song.title || ''}`;
    formStatus.textContent = '';
    dialog.showModal();
  }

  function showInlineInstrumentPreview(file, instrumentName, index) {
    const caption = document.getElementById('instrument-inline-preview-name');
    caption.textContent = `${instrumentName} · gambar ${index + 1}`;
    inlinePreview.querySelector('.preview-error')?.remove();
    inlinePreviewImage.hidden = false;
    inlinePreviewImage.removeAttribute('src');
    inlinePreview.hidden = false;
    setImageSourceWithFallback(inlinePreviewImage, file, () => {
      inlinePreviewImage.hidden = true;
      const error = document.createElement('p');
      error.className = 'preview-error';
      error.textContent = 'Gambar instrumen gagal dimuat.';
      inlinePreview.append(error);
    });
    inlinePreview.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function scoreImageCandidates(image) {
    const source = typeof image === 'string'
      ? image
      : String(image?.url || image?.driveUrl || image?.dataUrl || image?.data || '');
    if (/^(?:data:image\/|blob:)/i.test(source)) return [source];
    const id = String(image?.id || image?.fileId || source.match(/[?&]id=([^&]+)/)?.[1] || source.match(/\/d\/([^/]+)/)?.[1] || '');
    if (!id) return source ? [source] : [];
    const encodedId = encodeURIComponent(id);
    return [...new Set([
      `https://drive.google.com/thumbnail?id=${encodedId}&sz=w2000`,
      `https://lh3.googleusercontent.com/d/${encodedId}=w2000`,
      `https://drive.google.com/uc?export=view&id=${encodedId}`,
      source
    ].filter(Boolean))];
  }

  function scoreFilesFor(song, instrumentName) {
    const images = song?.images && typeof song.images === 'object' ? song.images : {};
    const entry = Object.entries(images).find(([name]) => normalize(name) === normalize(instrumentName));
    if (!entry || !entry[1]) return [];
    return Array.isArray(entry[1]) ? entry[1] : [entry[1]];
  }

  function setImageSourceWithFallback(imageElement, file, onFailure = null) {
    const candidates = scoreImageCandidates(file);
    let index = 0;
    imageElement.onerror = () => {
      index += 1;
      if (index < candidates.length) imageElement.src = candidates[index];
      else if (onFailure) onFailure();
    };
    if (candidates.length) imageElement.src = candidates[0];
    else if (onFailure) onFailure();
  }

  function renderScorePage() {
    resetScoreTransform();
    const files = scoreFilesFor(activeScoreSong, activeScoreInstrument);
    const file = files[activeScorePage];
    const candidates = scoreImageCandidates(file);
    scoreContent.replaceChildren();
    if (!candidates.length) {
      const empty = document.createElement('p');
      empty.className = 'score-preview-empty';
      empty.textContent = 'Gambar partitur tidak tersedia untuk instrumen ini.';
      scoreContent.append(empty);
    } else {
      const image = document.createElement('img');
      image.className = 'score-preview-image';
      image.alt = `Partitur ${activeScoreInstrument}, halaman ${activeScorePage + 1}`;
      image.loading = 'lazy';
      setImageSourceWithFallback(image, file, () => {
        const empty = document.createElement('p');
        empty.className = 'score-preview-empty';
        empty.textContent = 'Gambar partitur gagal dimuat.';
        scoreContent.replaceChildren(empty);
      });
      scoreContent.append(image);
    }
    scorePageStatus.textContent = files.length ? `${activeScoreInstrument} · ${activeScorePage + 1} / ${files.length}` : activeScoreInstrument;
    document.getElementById('previous-score-page').disabled = activeScorePage <= 0;
    document.getElementById('next-score-page').disabled = activeScorePage >= files.length - 1;
  }

  // Match Song Book: transform only the score image, keeping viewer controls fixed.
  let scoreZoom = 1;
  let scorePanX = 0;
  let scorePanY = 0;
  let scorePinchStart = null;
  let scorePanStart = null;
  const applyScoreTransform = () => {
    const image = scoreContent.querySelector('.score-preview-image');
    if (!image) return;
    image.style.setProperty('--score-zoom', String(scoreZoom));
    image.style.setProperty('--score-pan-x', `${scorePanX}px`);
    image.style.setProperty('--score-pan-y', `${scorePanY}px`);
  };
  const resetScoreTransform = () => {
    scoreZoom = 1;
    scorePanX = 0;
    scorePanY = 0;
    scorePinchStart = null;
    scorePanStart = null;
    applyScoreTransform();
  };
  scoreDialog.addEventListener('touchstart', (event) => {
    if (event.target.closest('button')) return;
    const image = scoreContent.querySelector('.score-preview-image');
    if (!image) return;
    if (event.touches.length === 2) {
      event.preventDefault();
      const [first, second] = event.touches;
      scorePinchStart = {
        distance: Math.hypot(second.clientX - first.clientX, second.clientY - first.clientY),
        zoom: scoreZoom,
        panX: scorePanX,
        panY: scorePanY
      };
      scorePanStart = null;
    } else if (event.touches.length === 1 && scoreZoom > 1.001 && event.target === image) {
      event.preventDefault();
      const touch = event.touches[0];
      scorePanStart = { x: touch.clientX, y: touch.clientY, panX: scorePanX, panY: scorePanY };
    }
  }, { passive: false });
  scoreDialog.addEventListener('touchmove', (event) => {
    const image = scoreContent.querySelector('.score-preview-image');
    if (!image) return;
    if (scorePinchStart && event.touches.length === 2) {
      event.preventDefault();
      const [first, second] = event.touches;
      const distance = Math.hypot(second.clientX - first.clientX, second.clientY - first.clientY);
      scoreZoom = Math.max(1, Math.min(5, scorePinchStart.zoom * distance / Math.max(scorePinchStart.distance, 1)));
      applyScoreTransform();
    } else if (scorePanStart && event.touches.length === 1 && scoreZoom > 1.001) {
      event.preventDefault();
      const touch = event.touches[0];
      scorePanX = scorePanStart.panX + touch.clientX - scorePanStart.x;
      scorePanY = scorePanStart.panY + touch.clientY - scorePanStart.y;
      applyScoreTransform();
    }
  }, { passive: false });
  scoreDialog.addEventListener('touchend', (event) => {
    if (event.touches.length < 2) scorePinchStart = null;
    if (!event.touches.length) scorePanStart = null;
  });
  scoreDialog.addEventListener('touchcancel', resetScoreTransform, { passive: true });

  function openScorePreview(song, preferredInstrument = '', preferredPage = 0) {
    activeScoreSong = song;
    const images = song.images && typeof song.images === 'object' ? song.images : {};
    const instruments = Object.entries(images)
      .map(([name, files]) => [name, Array.isArray(files) ? files : files ? [files] : []])
      .filter(([, files]) => files.length)
      .sort(([first], [second]) => {
        if (normalize(first) === 'partitur') return -1;
        if (normalize(second) === 'partitur') return 1;
        return first.localeCompare(second, 'id', { sensitivity: 'base' });
      });
    if (!instruments.some(([name]) => normalize(name) === 'partitur')) instruments.unshift(['Partitur', []]);
    scoreTabs.replaceChildren();
    document.getElementById('score-preview-title').textContent = `${song.category || ''} ${song.number || ''} · ${song.title || ''}`;
    if (!instruments.length) {
      activeScoreInstrument = '';
      activeScorePage = 0;
      scoreContent.replaceChildren();
      const empty = document.createElement('p');
      empty.className = 'score-preview-empty';
      empty.textContent = 'Belum ada gambar partitur untuk lagu ini.';
      scoreContent.append(empty);
      scorePageStatus.textContent = '';
      document.getElementById('previous-score-page').disabled = true;
      document.getElementById('next-score-page').disabled = true;
      scoreDialog.showModal();
      return;
    }
    activeScoreInstrument = instruments.find(([name]) => name === preferredInstrument)?.[0]
      || instruments.find(([name]) => normalize(name) === 'partitur')?.[0]
      || instruments[0][0];
    const activeFiles = instruments.find(([name]) => name === activeScoreInstrument)?.[1] || [];
    activeScorePage = Math.max(0, Math.min(Number(preferredPage) || 0, activeFiles.length - 1));
    instruments.forEach(([name]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'score-instrument-tab';
      button.textContent = name;
      button.setAttribute('aria-pressed', String(name === activeScoreInstrument));
      button.addEventListener('click', () => {
        activeScoreInstrument = name;
        activeScorePage = 0;
        scoreTabs.querySelectorAll('.score-instrument-tab').forEach((tab) => tab.setAttribute('aria-pressed', String(tab === button)));
        renderScorePage();
      });
      scoreTabs.append(button);
    });
    renderScorePage();
    scoreDialog.showModal();
  }

  function postUpdate(payload) {
    return new Promise((resolve, reject) => {
      const nonce = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const frameName = `instrument-editor-${nonce.replace(/[^a-z0-9]/gi, '')}`;
      const iframe = document.createElement('iframe');
      iframe.name = frameName;
      iframe.hidden = true;
      iframe.title = 'Pengiriman pengaturan instrumen';
      const postForm = document.createElement('form');
      postForm.method = 'POST';
      postForm.action = API_URL;
      postForm.target = frameName;
      postForm.hidden = true;
      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = 'payload';
      input.value = JSON.stringify({ ...payload, requestNonce: nonce });
      postForm.append(input);
      let done = false;
      const timer = setTimeout(() => finish(new Error('Apps Script tidak mengirim balasan.')), 120000);
      function finish(error, result) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        window.removeEventListener('message', onMessage);
        iframe.remove();
        postForm.remove();
        if (error) reject(error); else resolve(result);
      }
      function onMessage(event) {
        const reply = event.data;
        if (!reply || reply.app !== 'song-manager' || reply.nonce !== nonce) return;
        if (reply.ok) finish(null, reply.result);
        else finish(new Error(reply.error || 'Perubahan instrumen gagal disimpan.'));
      }
      window.addEventListener('message', onMessage);
      document.body.append(iframe, postForm);
      postForm.submit();
    });
  }

  function readImageFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        resolve({ originalName: file.name, mimeType: file.type || 'application/octet-stream', base64: dataUrl.split(',')[1] || '' });
      };
      reader.onerror = () => reject(new Error(`Gambar ${file.name} tidak dapat dibaca.`));
      reader.readAsDataURL(file);
    });
  }

  async function save(event) {
    event.preventDefault();
    if (!currentSong) return;
    const inputs = [...rows.querySelectorAll('.instrument-row:not(.is-protected) .instrument-name')];
    const editedNames = inputs.map((input) => input.value.trim());
    if (editedNames.some((name) => !name)) {
      formStatus.textContent = 'Pilih nama untuk setiap instrumen atau hapus baris kosong.';
      return;
    }
    const allNames = ['Partitur', ...editedNames];
    const unique = new Set(allNames.map(normalize));
    if (unique.size !== allNames.length) {
      formStatus.textContent = 'Nama instrumen tidak boleh duplikat atau menggunakan nama Partitur.';
      return;
    }
    const instruments = {};
    try {
      for (const input of inputs) {
        const imageInput = input.closest('.instrument-row').querySelector('.instrument-image');
        const files = [...imageInput.files];
        if (!input.dataset.originalName && !files.length) {
          formStatus.textContent = `Pilih setidaknya satu gambar partitur untuk ${input.value}.`;
          imageInput.focus();
          return;
        }
        if (files.length) instruments[input.value] = await Promise.all(files.map(readImageFile));
      }
    } catch (error) {
      formStatus.textContent = error.message || 'Gambar partitur tidak dapat dibaca.';
      return;
    }
    const instrumentRenames = [];
    Object.keys(currentSong.images && typeof currentSong.images === 'object' ? currentSong.images : {}).forEach((oldName) => {
      if (normalize(oldName) === 'partitur' && oldName !== 'Partitur') instrumentRenames.push({ from: oldName, to: 'Partitur' });
    });
    inputs.forEach((input, index) => {
      const oldName = input.dataset.originalName || '';
      const newName = editedNames[index];
      if (oldName && newName !== oldName) instrumentRenames.push({ from: oldName, to: newName });
    });
    const payload = {
      ...currentSong,
      action: 'update',
      instrumentNames: allNames,
      instrumentRenames,
      instruments
    };
    const button = document.getElementById('save-instruments');
    button.disabled = true;
    formStatus.textContent = 'Menyimpan perubahan…';
    try {
      const result = await postUpdate(payload);
      const images = result && result.images ? result.images : currentSong.images;
      const updatedSong = { ...currentSong, images };
      songs = [updatedSong, ...songs.filter((song) => String(song.id) !== String(currentSong.id))];
      rebuildSongSearchIndex();
      if (category.value !== 'ALL' && updatedSong.category !== category.value) category.value = 'ALL';
      if (search.value.trim() && !(songSearchIndex.get(updatedSong) || '').includes(normalize(search.value.trim()))) search.value = '';
      sort.value = 'RECENT';
      recentlyUpdatedSongId = String(updatedSong.id);
      clearTimeout(updateHighlightTimer);
      updateHighlightTimer = window.setTimeout(() => {
        recentlyUpdatedSongId = '';
        list.querySelectorAll('.manager-song-just-added').forEach((row) => {
          row.classList.remove('manager-song-just-added');
          row.querySelector('.manager-new-song-badge')?.remove();
        });
      }, 7000);
      try { localStorage.setItem(CACHE_KEY, JSON.stringify(songs)); } catch (_) { /* storage can be unavailable */ }
      renderList();
      dialog.close();
      currentSong = null;
      status.textContent = 'Perubahan instrumen berhasil disimpan.';
    } catch (error) {
      formStatus.textContent = error.message || 'Gagal menyimpan perubahan.';
    } finally {
      button.disabled = false;
    }
  }

  document.getElementById('add-instrument').addEventListener('click', () => {
    appendInstrument();
    if (!instrumentsLoaded) {
      formStatus.textContent = instrumentLoadFailed
        ? 'Baris sudah ditambahkan, tetapi daftar pilihan instrumen gagal dimuat.'
        : 'Baris sudah ditambahkan. Pilihan instrumen sedang dimuat…';
    } else {
      formStatus.textContent = '';
    }
  });
  document.getElementById('close-dialog').addEventListener('click', () => dialog.close());
  document.getElementById('cancel-dialog').addEventListener('click', () => dialog.close());
  document.getElementById('close-score-preview').addEventListener('click', () => scoreDialog.close());
  document.getElementById('close-instrument-inline-preview').addEventListener('click', () => {
    inlinePreview.hidden = true;
    inlinePreviewImage.removeAttribute('src');
    inlinePreviewImage.hidden = false;
    inlinePreview.querySelector('.preview-error')?.remove();
  });
  document.getElementById('previous-score-page').addEventListener('click', () => {
    if (activeScorePage > 0) { activeScorePage -= 1; renderScorePage(); }
  });
  document.getElementById('next-score-page').addEventListener('click', () => {
    const pageCount = scoreFilesFor(activeScoreSong, activeScoreInstrument).length;
    if (activeScorePage < pageCount - 1) { activeScorePage += 1; renderScorePage(); }
  });
  form.addEventListener('submit', save);
  list.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    const row = event.target.closest('.manager-song-row');
    const songId = button?.dataset.songId || row?.dataset.songId;
    if (!songId) return;
    const song = songs.find((item) => String(item.id) === songId);
    if (!song) return;
    if (button?.dataset.action === 'edit') openEditor(song);
    else openScorePreview(song);
  });
  list.addEventListener('scroll', () => {
    if (renderedCount >= visibleSongs.length) return;
    if (list.scrollTop + list.clientHeight >= list.scrollHeight - 180) renderList(false);
  }, { passive: true });
  search.addEventListener('input', () => {
    const query = normalize(search.value);
    if (isBookNumberSearchQuery(query)) sort.value = 'NUMBER_ASC';
    renderList();
  });
  [category, sort, instrumentFilter].forEach((control) => control.addEventListener('change', () => renderList()));
  instrumentFilter.addEventListener('blur', () => {
    if (!pendingInstrumentFilterOptions) return;
    const selectedInstrument = instrumentFilter.value;
    instrumentFilter.replaceChildren(new Option('Semua', 'ALL'), ...pendingInstrumentFilterOptions);
    pendingInstrumentFilterOptions = null;
    if ([...instrumentFilter.options].some((option) => option.value === selectedInstrument)) instrumentFilter.value = selectedInstrument;
  });
  document.getElementById('refresh-songs').addEventListener('click', () => loadSongs(true));

  try {
    const cachedInstruments = JSON.parse(localStorage.getItem(INSTRUMENT_CACHE_KEY) || '[]');
    if (Array.isArray(cachedInstruments)) {
      availableInstruments = cachedInstruments.filter((name) => typeof name === 'string' && normalize(name) !== 'partitur');
    }
  } catch (_) { /* ignore malformed or unavailable local cache */ }
  if (availableInstruments.length) rebuildSongSearchIndex();

  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || '[]');
    if (Array.isArray(cached) && cached.length) {
      songs = cached;
      rebuildSongSearchIndex();
      renderList();
      status.textContent = `${songs.length} lagu dari cache · memperbarui…`;
    }
  } catch (_) { /* ignore malformed or unavailable local cache */ }
  loadInstrumentOptions();
  loadSongs();
})();
