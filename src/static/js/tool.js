(() => {
  const REPO = 'angeloutsider/AngelOutsider';
  const BRANCH = 'main';
  const POSTS_PATH = 'src/posts';
  const IMAGES_PATH = 'src/static/images';
  const API_BASE = 'https://api.github.com';
  const BASE_URL = document.currentScript.dataset.baseUrl || '/';

  let elements = [];
  let dragSrcIndex = null;
  let currentFileSha = null;

  const TEXT_COLORS = [
    { name: 'Pink', value: '#F2928E' },
    { name: 'Green', value: '#AFC583' },
    { name: 'Cream', value: '#FCF8E7' },
    { name: 'Brown', value: '#563838' },
  ];

  const canvas = document.getElementById('canvas');
  const addParagraphBtn = document.getElementById('addParagraph');
  const addHeaderBtn = document.getElementById('addHeader');
  const addImageBtn = document.getElementById('addImage');
  const postDateEl = document.getElementById('postDate');
  const generateMarkdownBtn = document.getElementById('generateMarkdownBtn');
  const outputEl = document.getElementById('output');
  const copyBtn = document.getElementById('copyBtn');
  const previewPageBtn = document.getElementById('previewPageBtn');
  const commitBtn = document.getElementById('commitBtn');
  const commitStatus = document.getElementById('commitStatus');
  const postFileNameEl = document.getElementById('postFileName');
  const editorModeLabel = document.getElementById('editorModeLabel');

  const modalOverlay = document.getElementById('modalOverlay');
  const modalContent = document.getElementById('modalContent');
  const modalClose = document.getElementById('modalClose');
  const exportMdFromModal = document.getElementById('exportMdFromModal');

  postDateEl.valueAsDate = new Date();

  addParagraphBtn.addEventListener('click', () => addElement('paragraph'));
  addHeaderBtn.addEventListener('click', () => addElement('header'));
  addImageBtn.addEventListener('click', () => addElement('image'));
  generateMarkdownBtn.addEventListener('click', () => generateMarkdown());
  copyBtn.addEventListener('click', () => copyToClipboard());
  previewPageBtn.addEventListener('click', openModalWithRenderedPreview);
  modalClose.addEventListener('click', closeModal);
  modalOverlay.addEventListener('click', (e) => { if (e.target === modalOverlay) closeModal(); });
  exportMdFromModal.addEventListener('click', () => generateMarkdown(true));
  commitBtn.addEventListener('click', commitToGitHub);

  function getPat() {
    return sessionStorage.getItem('gh_pat') || '';
  }

  function contentsUrl(dir, filename) {
    if (/[\/\\]|^\.\.?$/.test(filename)) throw new Error(`Invalid file name: ${filename}`);
    return `${API_BASE}/repos/${REPO}/contents/${dir}/${encodeURIComponent(filename)}`;
  }

  function ghHeaders(extra = {}) {
    return {
      'Authorization': `token ${getPat()}`,
      'Accept': 'application/vnd.github.v3+json',
      'Content-Type': 'application/json',
      ...extra,
    };
  }

  async function init() {
    const params = new URLSearchParams(window.location.search);
    const file = params.get('file');
    if (file) {
      postFileNameEl.value = file.replace(/\.md$/, '');
      if (editorModeLabel) editorModeLabel.textContent = `Editing: ${file}`;
      await loadFromGitHub(file);
    }
  }

  async function loadFromGitHub(filename) {
    setCommitStatus('Loading post…', 'info');
    try {
      const res = await fetch(
        contentsUrl(POSTS_PATH, filename),
        { headers: ghHeaders() }
      );
      if (!res.ok) throw new Error(`GitHub API ${res.status}`);
      const data = await res.json();
      currentFileSha = data.sha;
      const bytes = Uint8Array.from(atob(data.content.replace(/\n/g, '')), c => c.charCodeAt(0));
      const raw = new TextDecoder().decode(bytes);
      parseMarkdownPost(raw);
      setCommitStatus('Post loaded.', 'success');
      setTimeout(() => setCommitStatus('', ''), 3000);
    } catch (err) {
      setCommitStatus(`Failed to load: ${err.message}`, 'error');
    }
  }

  function parseMarkdownPost(raw) {
    const fmMatch = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
    if (!fmMatch) return;

    const fm = fmMatch[1];
    const body = fmMatch[2].trim();

    function fmGet(key) {
      const quoted = fm.match(new RegExp(`^${key}:\\s*"((?:[^"\\\\\\n]|\\\\.)*)"`, 'm'));
      if (quoted) return quoted[1].replace(/\\(.)/g, '$1');
      const m = fm.match(new RegExp(`^${key}:\\s*(.*)$`, 'm'));
      return m ? m[1].trim() : '';
    }

    document.getElementById('postTitle').value = fmGet('title');
    document.getElementById('postAuthor').value = fmGet('author');
    document.getElementById('postDate').value = fmGet('date');

    const featuredRaw = fmGet('featuredImage');
    if (featuredRaw) {
      document.getElementById('featuredImage').value = featuredRaw.split('/').pop();
    }

    elements = [];
    const blocks = body.split(/\n{2,}/);
    for (const block of blocks) {
      const trimmed = block.trim();
      if (!trimmed) continue;

      if (trimmed.match(/^<p[\s>]/)) {
        const content = trimmed.replace(/^<p[^>]*>/, '').replace(/<\/p>$/, '').trim();
        elements.push({ id: nextId(), type: 'paragraph', content: sanitizeInline(content), imageData: '', styles: parseOpeningTagStyle(trimmed), caption: '' });

      } else if (trimmed.match(/^<h[1-3][\s>]/)) {
        const content = trimmed.replace(/^<h[1-3][^>]*>/, '').replace(/<\/h[1-3]>$/, '').trim();
        elements.push({ id: nextId(), type: 'header', content: sanitizeInline(content), imageData: '', styles: parseOpeningTagStyle(trimmed), caption: '' });

      } else if (trimmed.startsWith('<figure') || trimmed.startsWith('<img')) {
        elements.push(parseImageBlock(trimmed));
      } else if (trimmed.startsWith('</')) {
        // orphaned closing tag; skip
      } else if (trimmed && !trimmed.startsWith('<')) {
        // <p> split by inner blank lines; drop its trailing closing tag.
        const content = trimmed.replace(/\s*<\/[a-z]+>\s*$/i, '').trim();
        if (content) {
          elements.push({ id: nextId(), type: 'paragraph', content: sanitizeInline(content), imageData: '', styles: {}, caption: '' });
        }
      }
    }

    renderCanvas();
  }

  function parseImageBlock(block) {
    const srcM = block.match(/src="([^"]+)"/);
    const styleM = block.match(/style="([^"]+)"/);
    const captionM = block.match(/<figcaption[^>]*>([\s\S]*?)<\/figcaption>/i);
    const src = srcM ? srcM[1] : '';
    const cleanSrc = unescHtml(src)
      .replace(/\{\{[^}]+\}\}static\/images\//, '')
      .replace(/.*\/static\/images\//, '');
    const styles = styleM ? parseInlineStyle(unescHtml(styleM[1])) : { width: '100%', aspectRatio: 'auto' };
    const caption = captionM ? unescHtml(captionM[1].trim()) : '';
    return { id: nextId(), type: 'image', content: cleanSrc, imageData: '', styles, caption };
  }

  function parseOpeningTagStyle(block) {
    const openTag = block.match(/^<[^>]*>/);
    const styleM = openTag && openTag[0].match(/style="([^"]*)"/);
    return styleM ? parseInlineStyle(unescHtml(styleM[1])) : {};
  }

  function parseInlineStyle(styleStr) {
    const styles = {};
    styleStr.split(';').forEach(part => {
      const idx = part.indexOf(':');
      if (idx < 0) return;
      const key = part.slice(0, idx).trim();
      const val = part.slice(idx + 1).trim();
      if (key && val) {
        const camel = key.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        styles[camel] = val;
      }
    });
    return styles;
  }

  async function commitToGitHub() {
    const pat = getPat();
    if (!pat) {
      setCommitStatus('No GitHub token. Log in at /admin/ first.', 'error');
      return;
    }

    const rawName = postFileNameEl.value.trim() || 'untitled';
    const filename = rawName.replace(/\.md$/, '') + '.md';
    let postUrl;
    try {
      postUrl = contentsUrl(POSTS_PATH, filename);
    } catch (err) {
      setCommitStatus(err.message, 'error');
      return;
    }
    const markdown = generateMarkdown();

    setCommitStatus('Uploading images…', 'info');
    await uploadPendingImages();

    setCommitStatus('Committing…', 'info');

    const bytes = new TextEncoder().encode(markdown);
    const encoded = btoa(String.fromCharCode(...bytes));

    const body = {
      message: `${currentFileSha ? 'Update' : 'Add'} post: ${filename}`,
      content: encoded,
      branch: BRANCH,
    };
    if (currentFileSha) body.sha = currentFileSha;

    try {
      const res = await fetch(
        postUrl,
        { method: 'PUT', headers: ghHeaders(), body: JSON.stringify(body) }
      );
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || `HTTP ${res.status}`);
      }
      const data = await res.json();
      currentFileSha = data.content.sha;
      postFileNameEl.value = filename.replace('.md', '');
      if (editorModeLabel) editorModeLabel.textContent = `Editing: ${filename}`;
      setCommitStatus('Committed & pushed!', 'success');
    } catch (err) {
      setCommitStatus(`Commit failed: ${err.message}`, 'error');
    }
  }

  async function uploadImageToGitHub(filename, base64) {
    let existingSha;
    const url = contentsUrl(IMAGES_PATH, filename);
    const checkRes = await fetch(url, { headers: ghHeaders() });
    if (checkRes.ok) {
      const checkData = await checkRes.json();
      existingSha = checkData.sha;
    }
    const body = { message: `Upload image: ${filename}`, content: base64, branch: BRANCH };
    if (existingSha) body.sha = existingSha;
    await fetch(url, { method: 'PUT', headers: ghHeaders(), body: JSON.stringify(body) });
  }

  async function uploadPendingImages() {
    const featuredFile = document.getElementById('featuredImageFile').files[0];
    if (featuredFile) {
      try {
        const base64 = await fileToBase64(featuredFile);
        await uploadImageToGitHub(featuredFile.name, base64);
      } catch (_) {}
    }

    for (const el of elements) {
      if (el.type !== 'image' || !el.imageData || !el.content) continue;
      const base64 = el.imageData.split(',')[1];
      if (!base64) continue;
      try {
        await uploadImageToGitHub(el.content, base64);
        el.imageData = '';
      } catch (_) {}
    }
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => resolve(e.target.result.split(',')[1]);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  function setCommitStatus(msg, type) {
    commitStatus.textContent = msg;
    commitStatus.className = `commit-status ${type}`;
    commitStatus.style.display = msg ? 'block' : 'none';
  }

  function nextId() {
    return Date.now() + Math.floor(Math.random() * 1000) + elements.length;
  }

  function addElement(type) {
    elements.push({
      id: nextId(),
      type,
      content: '',
      imageData: '',
      caption: '',
      styles: type === 'image' ? { width: '100%', aspectRatio: 'auto' } : {},
    });
    renderCanvas();
  }

  function renderCanvas() {
    canvas.innerHTML = '';

    elements.forEach((el, index) => {
      const wrapper = document.createElement('div');
      wrapper.className = 'element';
      wrapper.draggable = true;
      wrapper.dataset.index = index;

      const header = document.createElement('div');
      header.className = 'element-header';

      const typeSpan = document.createElement('span');
      typeSpan.className = 'element-type';
      typeSpan.textContent = el.type;

      const rightControls = document.createElement('div');
      rightControls.style.display = 'flex';
      rightControls.style.flexWrap = 'wrap';
      rightControls.style.justifyContent = 'flex-end';
      rightControls.style.gap = '6px';

      let inputEl;
      if (el.type === 'image') {
        const styleBtn = document.createElement('button');
        styleBtn.className = 'element-style';
        styleBtn.textContent = 'Styles';
        styleBtn.addEventListener('click', () => openImageStylePanel(el.id));
        rightControls.appendChild(styleBtn);
      } else {
        inputEl = createRichEditor(el);
        rightControls.appendChild(createFormatToolbar(el, inputEl));
        rightControls.appendChild(createColorPicker(el, inputEl));
      }

      const removeBtn = document.createElement('button');
      removeBtn.className = 'element-remove';
      removeBtn.textContent = 'Remove';
      removeBtn.addEventListener('click', () => removeElement(el.id));
      rightControls.appendChild(removeBtn);

      header.appendChild(typeSpan);
      header.appendChild(rightControls);
      wrapper.appendChild(header);

      if (el.type === 'image') {
        const imageContainer = document.createElement('div');
        imageContainer.className = 'image-input-container';

        const fileInput = document.createElement('input');
        fileInput.type = 'file';
        fileInput.accept = 'image/*';
        fileInput.addEventListener('change', (ev) => {
          const file = ev.target.files[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = (e) => updateElement(el.id, file.name, e.target.result);
          reader.readAsDataURL(file);
        });

        const pathInput = document.createElement('input');
        pathInput.type = 'text';
        pathInput.placeholder = 'Or enter image filename (e.g., photo.jpg)';
        pathInput.value = el.content || '';
        pathInput.addEventListener('input', (ev) => updateElement(el.id, ev.target.value, ''));

        const captionInput = document.createElement('input');
        captionInput.type = 'text';
        captionInput.className = 'caption-input';
        captionInput.placeholder = 'Caption (optional)';
        captionInput.value = el.caption || '';
        // No re-render here; it would steal focus.
        captionInput.addEventListener('input', (ev) => updateCaption(el.id, ev.target.value));

        if (el.imageData || el.content) {
          const preview = document.createElement('img');
          preview.src = el.imageData || BASE_URL + 'static/images/' + el.content;
          preview.alt = '';
          preview.className = 'image-preview';
          Object.assign(preview.style, el.styles);
          imageContainer.appendChild(preview);

          if (el.caption) {
            const captionPreview = document.createElement('div');
            captionPreview.className = 'image-caption-preview';
            captionPreview.textContent = el.caption;
            imageContainer.appendChild(captionPreview);
          }
        }

        imageContainer.appendChild(fileInput);
        imageContainer.appendChild(pathInput);
        imageContainer.appendChild(captionInput);
        inputEl = imageContainer;
      }

      wrapper.appendChild(inputEl);

      wrapper.addEventListener('dragstart', (e) => {
        dragSrcIndex = index;
        wrapper.classList.add('dragging');
        try { e.dataTransfer.setData('text/plain', String(index)); } catch (_) {}
        e.dataTransfer.effectAllowed = 'move';
      });
      wrapper.addEventListener('dragend', () => {
        dragSrcIndex = null;
        wrapper.classList.remove('dragging');
        document.querySelectorAll('.element').forEach(n => n.classList.remove('drag-over'));
      });
      wrapper.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (dragSrcIndex !== null && dragSrcIndex !== index) wrapper.classList.add('drag-over');
      });
      wrapper.addEventListener('dragleave', () => wrapper.classList.remove('drag-over'));
      wrapper.addEventListener('drop', (e) => {
        e.preventDefault();
        wrapper.classList.remove('drag-over');
        const src = dragSrcIndex !== null ? dragSrcIndex : parseInt(e.dataTransfer.getData('text/plain') || '-1', 10);
        if (isFinite(src) && src >= 0 && src !== index) {
          const [moved] = elements.splice(src, 1);
          elements.splice(index, 0, moved);
          renderCanvas();
        }
        dragSrcIndex = null;
      });

      canvas.appendChild(wrapper);
    });
  }

  function updateElement(id, value, imageData = '') {
    const idx = elements.findIndex(e => e.id === id);
    if (idx < 0) return;
    elements[idx].content = value;
    if (imageData !== '') elements[idx].imageData = imageData;
    if (imageData) renderCanvas();
  }

  function updateCaption(id, value) {
    const idx = elements.findIndex(e => e.id === id);
    if (idx >= 0) elements[idx].caption = value;
  }

  function removeElement(id) {
    elements = elements.filter(e => e.id !== id);
    renderCanvas();
  }

  function updateImageStyles(id, newStyles) {
    const idx = elements.findIndex(e => e.id === id);
    if (idx >= 0) {
      elements[idx].styles = { ...elements[idx].styles, ...newStyles };
      renderCanvas();
    }
  }

  function createColorPicker(el, editor) {
    const picker = document.createElement('div');
    picker.className = 'color-picker';

    const current = (el.styles.color || '').toUpperCase();
    [{ name: 'Default', value: '' }, ...TEXT_COLORS].forEach(({ name, value }) => {
      const swatch = document.createElement('button');
      swatch.type = 'button';
      swatch.className = 'color-swatch' + (value ? '' : ' color-swatch-default');
      if (value) swatch.style.backgroundColor = value;
      swatch.title = (value ? `${name} (${value})` : 'Default color') + ' (selected text, or whole block if nothing is selected)';
      swatch.setAttribute('aria-label', swatch.title);
      if (value.toUpperCase() === current) swatch.classList.add('selected');
      // Keep the text selection when the swatch is clicked.
      swatch.addEventListener('mousedown', (ev) => ev.preventDefault());
      swatch.addEventListener('click', () => applyColor(el, editor, value));
      picker.appendChild(swatch);
    });
    return picker;
  }

  function applyColor(el, editor, color) {
    if (!selectionIn(editor, true)) {
      setTextColor(el.id, color);
      return;
    }
    document.execCommand('styleWithCSS', false, false);
    document.execCommand('foreColor', false, color || CLEAR_COLOR);
    syncEditor(el, editor);
    // Swap the placeholder color out of the editor too.
    if (!color) editor.innerHTML = el.content;
  }

  // ----- Rich text (inline formatting) -----

  const FORMAT_BUTTONS = [
    { cmd: 'bold', label: 'B', title: 'Bold (Ctrl+B)', style: 'font-weight:700' },
    { cmd: 'italic', label: 'I', title: 'Italic (Ctrl+I)', style: 'font-style:italic' },
    { cmd: 'underline', label: 'U', title: 'Underline (Ctrl+U)', style: 'text-decoration:underline' },
    { cmd: 'strikeThrough', label: 'S', title: 'Strikethrough', style: 'text-decoration:line-through' },
    { cmd: 'superscript', label: 'x²', title: 'Superscript' },
    { cmd: 'subscript', label: 'x₂', title: 'Subscript' },
    { cmd: 'link', label: 'Link', title: 'Add or remove link (Ctrl+K)' },
    { cmd: 'clear', label: 'Clear', title: 'Clear formatting on selected text' },
  ];
  const STATEFUL_CMDS = ['bold', 'italic', 'underline', 'strikeThrough', 'superscript', 'subscript'];

  // Stand-in color for "Default"; the sanitizer drops it, leaving the text uncolored.
  const CLEAR_COLOR = '#010203';

  function createRichEditor(el) {
    const editor = document.createElement('div');
    editor.className = 'rich-editor rich-editor-' + el.type;
    editor.contentEditable = 'true';
    editor.setAttribute('role', 'textbox');
    editor.dataset.placeholder = el.type === 'header' ? 'Enter header text' : 'Enter paragraph text';
    if (el.type === 'paragraph') editor.setAttribute('aria-multiline', 'true');
    editor.innerHTML = el.content || '';
    editor.style.color = el.styles.color || '';
    toggleEmpty(editor);

    editor.addEventListener('input', () => syncEditor(el, editor));
    editor.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        if (el.type === 'paragraph') document.execCommand('insertLineBreak');
      } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
        ev.preventDefault();
        runFormat('link', el, editor);
      }
    });
    // Paste as plain text so outside styles don't sneak in.
    editor.addEventListener('paste', (ev) => {
      ev.preventDefault();
      let text = (ev.clipboardData || window.clipboardData).getData('text/plain') || '';
      text = text.replace(/\r\n?/g, '\n');
      if (el.type === 'header') text = text.replace(/\n+/g, ' ');
      document.execCommand('insertText', false, text);
    });
    // Block drag-reorder while selecting text inside the editor.
    editor.addEventListener('mousedown', () => {
      const wrapper = editor.closest('.element');
      if (wrapper) wrapper.draggable = false;
    });
    editor.addEventListener('mouseup', () => {
      const wrapper = editor.closest('.element');
      if (wrapper) wrapper.draggable = true;
    });
    editor.addEventListener('dragstart', (ev) => ev.stopPropagation());
    return editor;
  }

  function createFormatToolbar(el, editor) {
    const bar = document.createElement('div');
    bar.className = 'format-toolbar';
    FORMAT_BUTTONS.forEach(({ cmd, label, title, style }) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'format-btn';
      btn.dataset.cmd = cmd;
      btn.textContent = label;
      btn.title = title;
      btn.setAttribute('aria-label', title);
      if (style) btn.style.cssText = style;
      btn.addEventListener('mousedown', (ev) => ev.preventDefault());
      btn.addEventListener('click', () => runFormat(cmd, el, editor));
      bar.appendChild(btn);
    });
    editor._toolbar = bar;
    return bar;
  }

  function runFormat(cmd, el, editor) {
    if (!selectionIn(editor)) editor.focus();
    document.execCommand('styleWithCSS', false, false);

    if (cmd === 'link') {
      const sel = window.getSelection();
      const range = sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
      const existing = closestInEditor(range && range.startContainer, 'A', editor);
      if (existing && !(range && !range.collapsed && !existing.contains(range.endContainer))) {
        // Inside a link: unwrap it.
        existing.replaceWith(...existing.childNodes);
      } else {
        if (!range || range.collapsed) {
          alert('Select the text you want to turn into a link first.');
          return;
        }
        const input = prompt('Link URL (e.g. https://example.com):', 'https://');
        const href = safeHref(input);
        if (!href) return;
        editor.focus();
        sel.removeAllRanges();
        sel.addRange(range);
        document.execCommand('createLink', false, href);
      }
    } else if (cmd === 'clear') {
      document.execCommand('removeFormat');
      document.execCommand('unlink');
    } else {
      document.execCommand(cmd);
    }
    syncEditor(el, editor);
    updateToolbarState();
  }

  function syncEditor(el, editor) {
    toggleEmpty(editor);
    updateElement(el.id, sanitizeInline(editor.innerHTML));
  }

  function toggleEmpty(editor) {
    editor.classList.toggle('is-empty', !editor.textContent.trim() && !editor.querySelector('img'));
  }

  function selectionIn(editor, requireRange = false) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return false;
    if (requireRange && sel.isCollapsed) return false;
    return editor.contains(sel.getRangeAt(0).commonAncestorContainer);
  }

  function closestInEditor(node, tagName, editor) {
    while (node && node !== editor) {
      if (node.nodeType === Node.ELEMENT_NODE && node.tagName === tagName) return node;
      node = node.parentNode;
    }
    return null;
  }

  function updateToolbarState() {
    document.querySelectorAll('.format-btn.active').forEach(b => b.classList.remove('active'));
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    let node = sel.anchorNode;
    const editor = node && (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)?.closest('.rich-editor');
    if (!editor || !editor._toolbar) return;
    STATEFUL_CMDS.forEach(cmd => {
      let on = false;
      try { on = document.queryCommandState(cmd); } catch (_) {}
      const btn = editor._toolbar.querySelector(`[data-cmd="${cmd}"]`);
      if (btn && on) btn.classList.add('active');
    });
    const linkBtn = editor._toolbar.querySelector('[data-cmd="link"]');
    if (linkBtn && closestInEditor(node, 'A', editor)) linkBtn.classList.add('active');
  }
  document.addEventListener('selectionchange', updateToolbarState);

  // Whitelist inline markup; everything else is unwrapped to plain text.
  const INLINE_TAGS = {
    B: 'strong', STRONG: 'strong', I: 'em', EM: 'em', U: 'u', INS: 'u',
    S: 's', STRIKE: 's', DEL: 's', SUP: 'sup', SUB: 'sub',
  };

  function sanitizeInline(html) {
    const doc = new DOMParser().parseFromString(`<body>${html || ''}</body>`, 'text/html');
    return serializeInline(doc.body).replace(/^(?:\s|<br>)+|(?:\s|<br>)+$/g, '');
  }

  function serializeInline(node) {
    let out = '';
    node.childNodes.forEach(child => {
      if (child.nodeType === Node.TEXT_NODE) {
        out += escHtml(child.nodeValue.replace(/ /g, ' '));
        return;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) return;
      const tag = child.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE') return;
      if (tag === 'BR') { out += '<br>'; return; }

      let inner = serializeInline(child);
      if (tag === 'DIV' || tag === 'P') {
        if (out && !out.endsWith('<br>')) out += '<br>';
        out += inner;
        return;
      }
      if (!inner) return;

      if (tag === 'A') {
        const href = safeHref(child.getAttribute('href'));
        if (href) inner = `<a href="${escHtml(href)}">${inner}</a>`;
      } else if (INLINE_TAGS[tag]) {
        const t = INLINE_TAGS[tag];
        inner = `<${t}>${inner}</${t}>`;
      }

      // Browsers sometimes express formatting as CSS on spans.
      const st = child.style;
      if (st) {
        if (/^(bold|[6-9]00)$/.test(st.fontWeight) && !INLINE_TAGS[tag]) inner = `<strong>${inner}</strong>`;
        if (st.fontStyle === 'italic' && !INLINE_TAGS[tag]) inner = `<em>${inner}</em>`;
        const deco = `${st.textDecorationLine || ''} ${st.textDecoration || ''}`;
        if (/underline/.test(deco) && tag !== 'U') inner = `<u>${inner}</u>`;
        if (/line-through/.test(deco) && !['S', 'STRIKE', 'DEL'].includes(tag)) inner = `<s>${inner}</s>`;
      }
      const color = normalizeColor(tag === 'FONT' ? child.getAttribute('color') : '') || normalizeColor(st && st.color);
      if (color) inner = `<span style="color: ${color}">${inner}</span>`;

      out += inner;
    });
    return out;
  }

  function normalizeColor(value) {
    const v = String(value || '').trim();
    let hex = '';
    if (/^#[0-9a-f]{6}$/i.test(v)) {
      hex = v;
    } else if (/^#[0-9a-f]{3}$/i.test(v)) {
      hex = '#' + v.slice(1).split('').map(c => c + c).join('');
    } else {
      const m = v.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*[\d.]+\s*)?\)$/i);
      if (m) hex = '#' + m.slice(1, 4).map(n => Math.min(255, +n).toString(16).padStart(2, '0')).join('');
    }
    hex = hex.toUpperCase();
    return hex === CLEAR_COLOR.toUpperCase() ? '' : hex;
  }

  function safeHref(value) {
    let v = String(value || '').trim();
    if (!v || v === 'https://') return '';
    if (/^(https?:|mailto:)/i.test(v) || /^[\/#]/.test(v)) return v;
    if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return ''; // javascript:, data:, etc.
    return 'https://' + v;
  }

  function hasText(html) {
    return /\S/.test(String(html || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' '));
  }

  function setTextColor(id, color) {
    const idx = elements.findIndex(e => e.id === id);
    if (idx < 0) return;
    const styles = { ...elements[idx].styles };
    if (color) styles.color = color; else delete styles.color;
    elements[idx].styles = styles;
    renderCanvas();
  }

  function openImageStylePanel(imageId) {
    const imgEl = elements.find(e => e.id === imageId);
    if (!imgEl) return;

    const panel = document.createElement('div');
    panel.className = 'style-panel-overlay';

    const panelContent = document.createElement('div');
    panelContent.className = 'style-panel';

    const panelTitle = document.createElement('h3');
    panelTitle.textContent = 'Image Styling';
    panelContent.appendChild(panelTitle);

    panelContent.appendChild(createStyleGroup('Width', 'width', imgEl.styles.width || '100%', null));
    panelContent.appendChild(createStyleGroup('Height', 'height', imgEl.styles.height || 'auto', null));
    panelContent.appendChild(createStyleGroup('Aspect Ratio', 'aspectRatio', imgEl.styles.aspectRatio || 'auto', ['auto', '16/9', '4/3', '1/1', '3/2']));
    panelContent.appendChild(createStyleGroup('Object Fit', 'objectFit', imgEl.styles.objectFit || 'cover', ['cover', 'contain', 'fill', 'scale-down']));
    panelContent.appendChild(createStyleGroup('Border Radius', 'borderRadius', imgEl.styles.borderRadius || '0px', null));
    panelContent.appendChild(createStyleGroup('Margin', 'margin', imgEl.styles.margin || '0px', null));
    panelContent.appendChild(createStyleGroup('Box Shadow', 'boxShadow', imgEl.styles.boxShadow || 'none', null));
    panelContent.appendChild(createStyleGroup('Opacity', 'opacity', imgEl.styles.opacity || '1', null, true));

    const buttonGroup = document.createElement('div');
    buttonGroup.className = 'style-panel-buttons';

    const applyBtn = document.createElement('button');
    applyBtn.textContent = 'Apply';
    applyBtn.className = 'apply-btn';
    applyBtn.addEventListener('click', () => {
      const newStyles = {};
      panelContent.querySelectorAll('[data-style-key]').forEach(input => {
        const key = input.dataset.styleKey;
        const value = input.value.trim();
        if (value) newStyles[key] = value;
      });
      updateImageStyles(imageId, newStyles);
      panel.remove();
    });

    const resetBtn = document.createElement('button');
    resetBtn.textContent = 'Reset';
    resetBtn.className = 'reset-btn';
    resetBtn.addEventListener('click', () => {
      updateImageStyles(imageId, { width: '100%', height: 'auto', aspectRatio: 'auto', objectFit: 'cover', borderRadius: '0px', margin: '0px', boxShadow: 'none', opacity: '1' });
      panel.remove();
    });

    const cancelBtn = document.createElement('button');
    cancelBtn.textContent = 'Cancel';
    cancelBtn.className = 'cancel-btn';
    cancelBtn.addEventListener('click', () => panel.remove());

    buttonGroup.appendChild(applyBtn);
    buttonGroup.appendChild(resetBtn);
    buttonGroup.appendChild(cancelBtn);
    panelContent.appendChild(buttonGroup);
    panel.appendChild(panelContent);
    panel.addEventListener('click', (e) => { if (e.target === panel) panel.remove(); });
    document.body.appendChild(panel);
  }

  function createStyleGroup(label, styleKey, currentValue, presets = null, isRange = false) {
    const group = document.createElement('div');
    group.className = 'style-group';

    const labelEl = document.createElement('label');
    labelEl.textContent = label;
    group.appendChild(labelEl);

    if (presets) {
      const select = document.createElement('select');
      select.dataset.styleKey = styleKey;
      presets.forEach(p => {
        const opt = document.createElement('option');
        opt.value = p;
        opt.textContent = p;
        if (p === currentValue) opt.selected = true;
        select.appendChild(opt);
      });
      group.appendChild(select);
    } else if (isRange) {
      const input = document.createElement('input');
      input.type = 'range';
      input.min = '0';
      input.max = '1';
      input.step = '0.1';
      input.value = currentValue;
      input.dataset.styleKey = styleKey;
      const display = document.createElement('span');
      display.className = 'range-display';
      display.textContent = currentValue;
      input.addEventListener('input', (e) => { display.textContent = e.target.value; });
      group.appendChild(input);
      group.appendChild(display);
    } else {
      const input = document.createElement('input');
      input.type = 'text';
      input.value = currentValue;
      input.placeholder = 'e.g., 100%, 300px, 20px';
      input.dataset.styleKey = styleKey;
      group.appendChild(input);
    }

    return group;
  }

  function generateMarkdown(fromModalExport = false) {
    const title = document.getElementById('postTitle').value || 'Untitled';
    const author = document.getElementById('postAuthor').value || 'Unknown';
    const date = document.getElementById('postDate').value;
    const uploadedFile = document.getElementById('featuredImageFile').files[0];
    const typedPath = document.getElementById('featuredImage')?.value || '';
    const featured = uploadedFile ? uploadedFile.name : (typedPath || 'default.png');

    let content = '';
    elements.forEach(el => {
      if (el.type === 'paragraph' && hasText(el.content)) {
        content += `<p${colorAttr(el)}>${sanitizeInline(el.content)}</p>\n\n`;
      } else if (el.type === 'header' && hasText(el.content)) {
        content += `<h1${colorAttr(el)}>${sanitizeInline(el.content)}</h1>\n\n`;
      } else if (el.type === 'image' && el.content.trim()) {
        const styleAttr = stylesToInline(el.styles);
        const img = `<img src="{{ site.baseUrl }}static/images/${escHtml(el.content)}" style="${escHtml(styleAttr)}">`;
        const caption = (el.caption || '').trim();
        // No blank lines in <figure>; the loader splits on them.
        content += caption
          ? `<figure class="post-figure">\n  ${img}\n  <figcaption class="image-caption">${escHtml(caption)}</figcaption>\n</figure>\n\n`
          : `${img}\n\n`;
      }
    });

    const markdown = `---\ntitle: "${escYaml(title)}"\nauthor: "${escYaml(author)}"\ndate: ${date}\nfeaturedImage: "/static/images/${escYaml(featured)}"\nlayout: "layouts/post.njk"\ntags: post\n---\n\n${content}`;

    outputEl.textContent = markdown;
    outputEl.style.display = 'block';
    copyBtn.style.display = 'inline-block';

    if (fromModalExport) copyToClipboard(true);

    return markdown;
  }

  function colorAttr(el) {
    const color = el.styles && el.styles.color;
    return color ? ` style="color: ${escHtml(color)}"` : '';
  }

  function stylesToInline(styles) {
    return Object.entries(styles)
      .map(([k, v]) => `${k.replace(/([A-Z])/g, '-$1').toLowerCase()}: ${v}`)
      .join('; ');
  }

  function copyToClipboard(suppressAlert) {
    const text = outputEl.textContent || '';
    if (!navigator.clipboard) {
      if (!suppressAlert) alert('Clipboard API not supported.');
      return;
    }
    navigator.clipboard.writeText(text).then(
      () => { if (!suppressAlert) alert('Copied to clipboard!'); },
      (err) => { if (!suppressAlert) alert('Could not copy: ' + err); }
    );
  }

  function openModalWithRenderedPreview() {
    if (!document.querySelector('link[href*="blog-style.css"]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = BASE_URL + 'static/css/blog-style.css';
      document.head.appendChild(link);
      const override = document.createElement('style');
      override.id = 'tool-blog-override';
      override.textContent = 'body { display: block !important; background-color: #fff !important; align-items: initial !important; }';
      document.head.appendChild(override);
    }

    modalContent.innerHTML = '';

    const title = document.getElementById('postTitle').value || 'Untitled';
    const author = document.getElementById('postAuthor').value || 'Unknown';
    const date = document.getElementById('postDate').value || new Date().toISOString().split('T')[0];

    const article = document.createElement('article');
    article.className = 'post-container';

    const postHeader = document.createElement('header');
    postHeader.className = 'post-header';

    const backBtn = document.createElement('a');
    backBtn.href = '#';
    backBtn.className = 'back-button';
    backBtn.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M15 18L9 12L15 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    backBtn.addEventListener('click', (e) => { e.preventDefault(); closeModal(); });

    const titleEl = document.createElement('h1');
    titleEl.className = 'post-heading';
    titleEl.textContent = title;

    postHeader.appendChild(backBtn);
    postHeader.appendChild(titleEl);
    article.appendChild(postHeader);

    const postMeta = document.createElement('div');
    postMeta.className = 'post-meta';
    const authorEl = document.createElement('p');
    authorEl.className = 'post-author';
    authorEl.textContent = `by ${author} • ${date}`;
    postMeta.appendChild(authorEl);
    article.appendChild(postMeta);

    const contentDiv = document.createElement('div');
    contentDiv.className = 'post-content';

    const textCol = document.createElement('div');
    textCol.className = 'post-text-col';
    const imageCol = document.createElement('div');
    imageCol.className = 'post-image-col';

    elements.forEach(el => {
      if (el.type === 'paragraph' && hasText(el.content)) {
        const p = document.createElement('p');
        p.innerHTML = sanitizeInline(el.content);
        if (el.styles.color) p.style.color = el.styles.color;
        textCol.appendChild(p);
      } else if (el.type === 'header' && hasText(el.content)) {
        const h1 = document.createElement('h1');
        h1.innerHTML = sanitizeInline(el.content);
        if (el.styles.color) h1.style.color = el.styles.color;
        textCol.appendChild(h1);
      } else if (el.type === 'image' && (el.imageData || el.content.trim())) {
        const img = document.createElement('img');
        img.src = el.imageData || BASE_URL + 'static/images/' + el.content;
        img.alt = '';
        Object.assign(img.style, el.styles);

        const caption = (el.caption || '').trim();
        if (caption) {
          const figure = document.createElement('figure');
          figure.className = 'post-figure';
          const figcaption = document.createElement('figcaption');
          figcaption.className = 'image-caption';
          figcaption.textContent = caption;
          figure.appendChild(img);
          figure.appendChild(figcaption);
          imageCol.appendChild(figure);
        } else {
          imageCol.appendChild(img);
        }
      }
    });

    contentDiv.appendChild(textCol);
    contentDiv.appendChild(imageCol);
    article.appendChild(contentDiv);
    modalContent.appendChild(article);
    modalOverlay.style.display = 'flex';
    modalContent.focus();
  }

  function closeModal() {
    modalOverlay.style.display = 'none';
  }

  // Braces are escaped because posts are rendered through Nunjucks.
  function escHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;')
      .replace(/\{/g, '&#123;').replace(/\}/g, '&#125;');
  }

  function unescHtml(str) {
    return String(str || '')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#123;/g, '{')
      .replace(/&#125;/g, '}').replace(/&amp;/g, '&');
  }

  function escYaml(str) {
    return String(str || '')
      .replace(/\\/g, '\\\\').replace(/"/g, '\\"')
      .replace(/[\r\n]+/g, ' ');
  }

  renderCanvas();
  init();

  window._bloggen = {
    getElements: () => elements,
    setElements: (arr) => { elements = arr; renderCanvas(); },
  };
})();
