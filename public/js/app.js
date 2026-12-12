import { renderPartVisual } from "/js/illustrations.js";

const state = {
  settings: {},
  categories: [],
  parts: [],
  activeCategory: "all",
  activeBrand: "all",
  quickBrand: "all",
  inStockOnly: false,
  searchQuery: "",
  sortBy: "relevance",
  viewMode: "grid", // "grid" | "table"
  page: 1,
  pageSize: 24,
  isAdmin: sessionStorage.getItem("sp_adm_active") === "1",
  quote: JSON.parse(localStorage.getItem("sp_quote_v1") || "[]"),
  pastedMatches: []
};

const $ = (id) => document.getElementById(id);

const BRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

function formatBRL(val) {
  return BRL.format(Number(val || 0));
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function calcMarginPct(cost, sale) {
  const c = Number(cost || 0);
  const s = Number(sale || 0);
  if (c <= 0) return 0;
  return ((s - c) / c) * 100;
}

function showToast(msg) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  $("toastContainer").appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

// API helpers
async function apiFetch(url, options = {}) {
  const adminPin = sessionStorage.getItem("sp_adm_pin") || "";
  const res = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(adminPin ? { "X-Admin-Pin": adminPin } : {}),
      ...(options.headers || {})
    }
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Erro na requisição");
  return data;
}

async function loadCatalog() {
  const data = await apiFetch("/api/catalog");
  state.settings = data.settings || {};
  state.categories = data.categories || [];
  state.parts = data.parts || [];
  applySettingsToUI();
  populateBrandFilter();
  renderAll();
}

function applySettingsToUI() {
  const s = state.settings;
  $("utilityPhone").textContent = s.phoneDisplay || "(12) 3908-5555";
  $("footerAddress").textContent = `Matriz: ${s.address || ""}`;
  $("footerPhone").textContent = s.phoneDisplay || "(12) 3908-5555";
  $("footerWhatsapp").textContent = s.whatsappDisplay || "(12) 99169-8679";

  const waBase = `https://wa.me/${s.whatsapp || "5512991698679"}?text=${encodeURIComponent(
    "Olá! Vim pelo Portal Técnico de Peças da Santos & Porto e gostaria de atendimento."
  )}`;
  $("headerWhatsappLink").href = waBase;
  $("sidebarWhatsappLink").href = waBase;
}

function populateBrandFilter() {
  const select = $("brandFilter");
  const current = select.value;
  const brands = [...new Set(state.parts.map((p) => p.brand).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, "pt-BR")
  );
  select.innerHTML =
    `<option value="all">Todas as marcas (${brands.length})</option>` +
    brands.map((b) => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`).join("");
  if (brands.includes(current)) select.value = current;
}

function getCategoryName(slug) {
  const found = state.categories.find((c) => c.slug === slug);
  return found ? found.name : slug;
}

function matchesQuickBrand(part, qb) {
  if (qb === "all") return true;
  const hay = [part.name, part.brand, part.description, ...(part.models || [])].join(" ").toLowerCase();
  if (qb === "hangcha") return hay.includes("hangcha") || hay.includes("xinchai");
  if (qb === "toyota") return hay.includes("toyota");
  if (qb === "hyster") return hay.includes("hyster") || hay.includes("yale");
  if (qb === "heli") return hay.includes("heli");
  if (qb === "linde") return hay.includes("linde") || hay.includes("still");
  if (qb === "clark") return hay.includes("clark");
  if (qb === "litio") return /lítio|litio|elétric|eletric|48v|80v|24v|paleteira|retrátil|retratil|curtis|zapi/.test(hay);
  return true;
}

function getFilteredParts() {
  const q = state.searchQuery.trim().toLowerCase();
  let list = state.parts.filter((part) => {
    if (state.activeCategory !== "all" && part.category !== state.activeCategory) return false;
    if (state.activeBrand !== "all" && part.brand !== state.activeBrand) return false;
    if (!matchesQuickBrand(part, state.quickBrand)) return false;
    if (state.inStockOnly && Number(part.stock || 0) <= 0) return false;
    if (q) {
      const hay = [
        part.sku,
        part.name,
        part.brand,
        part.description,
        getCategoryName(part.category),
        ...(part.oemCodes || []),
        ...(part.models || []),
        ...Object.entries(part.specs || {}).flat()
      ]
        .join(" ")
        .toLowerCase();
      return q.split(/\s+/).every((tok) => hay.includes(tok));
    }
    return true;
  });

  if (state.sortBy === "price_asc") list.sort((a, b) => a.salePrice - b.salePrice);
  else if (state.sortBy === "price_desc") list.sort((a, b) => b.salePrice - a.salePrice);
  else if (state.sortBy === "name_asc") list.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  else if (state.sortBy === "sku_asc") list.sort((a, b) => a.sku.localeCompare(b.sku, "pt-BR"));

  return list;
}

function renderAll() {
  renderAdminState();
  renderCategories();
  renderCatalog();
  renderQuoteBadge();
}

function renderAdminState() {
  const pill = $("btnAdminToggle");
  const bar = $("adminBar");
  if (state.isAdmin) {
    pill.classList.add("active");
    $("admToggleLabel").textContent = "ADM Ativo";
    bar.classList.remove("hidden");

    const count = state.parts.length;
    const withCost = state.parts.filter((p) => Number(p.costPrice) > 0);
    const avgMargin = withCost.length
      ? withCost.reduce((acc, p) => acc + calcMarginPct(p.costPrice, p.salePrice), 0) / withCost.length
      : 0;
    $("admKpiCount").textContent = String(count);
    $("admKpiMargin").textContent = `${avgMargin.toFixed(1)}%`;
    $("admKpiPublic").textContent = state.settings.showPricesToPublic ? "Visíveis" : "Sob Consulta";
  } else {
    pill.classList.remove("active");
    $("admToggleLabel").textContent = "Modo ADM";
    bar.classList.add("hidden");
  }
  $("heroTotalParts").textContent = String(state.parts.length);
}

function renderCategories() {
  const counts = {};
  for (const p of state.parts) {
    counts[p.category] = (counts[p.category] || 0) + 1;
  }
  const nav = $("categoryList");
  const allBtn = `
    <button type="button" class="cat-btn ${state.activeCategory === "all" ? "active" : ""}" data-cat="all">
      <span>Todas as Famílias</span>
      <span class="cat-count">${state.parts.length}</span>
    </button>
  `;
  const items = state.categories
    .map(
      (cat) => `
      <button type="button" class="cat-btn ${state.activeCategory === cat.slug ? "active" : ""}" data-cat="${cat.slug}">
        <span>${escapeHtml(cat.short || cat.name)}</span>
        <span class="cat-count">${counts[cat.slug] || 0}</span>
      </button>
    `
    )
    .join("");
  nav.innerHTML = allBtn + items;

  nav.querySelectorAll(".cat-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activeCategory = btn.dataset.cat;
      state.page = 1;
      $("sidebar").classList.remove("open");
      renderCategories();
      renderCatalog();
    });
  });
}

function stockBadgeHtml(stock) {
  const n = Number(stock || 0);
  if (n >= 5) return `<span class="stock-badge stock-ok">Em estoque (${n})</span>`;
  if (n > 0) return `<span class="stock-badge stock-low">Últimas ${n} un.</span>`;
  return `<span class="stock-badge stock-out">Sob encomenda</span>`;
}

function renderCatalog() {
  const list = getFilteredParts();
  $("resultCount").textContent = String(list.length);

  const catPill = $("activeCategoryPill");
  if (state.activeCategory !== "all") {
    catPill.textContent = `${getCategoryName(state.activeCategory)} ×`;
    catPill.classList.remove("hidden");
  } else {
    catPill.classList.add("hidden");
  }

  const container = $("catalogContainer");
  const empty = $("emptyState");
  const pagBar = $("paginationBar");

  if (!list.length) {
    container.innerHTML = "";
    empty.classList.remove("hidden");
    pagBar.classList.add("hidden");
    return;
  }
  empty.classList.add("hidden");

  const totalPages = state.pageSize === 0 ? 1 : Math.max(1, Math.ceil(list.length / state.pageSize));
  if (state.page > totalPages) state.page = totalPages;
  const pageItems =
    state.pageSize === 0
      ? list
      : list.slice((state.page - 1) * state.pageSize, state.page * state.pageSize);

  if (state.viewMode === "table") {
    container.className = "catalog-table-wrap";
    renderTableView(container, pageItems);
  } else {
    container.className = "catalog-grid";
    renderGridView(container, pageItems);
  }

  renderPagination(list.length, totalPages);
}

function renderPagination(totalItems, totalPages) {
  const bar = $("paginationBar");
  if (totalItems <= 24 && state.pageSize !== 0) {
    bar.classList.add("hidden");
    return;
  }
  bar.classList.remove("hidden");
  const start = state.pageSize === 0 ? 1 : (state.page - 1) * state.pageSize + 1;
  const end = state.pageSize === 0 ? totalItems : Math.min(totalItems, state.page * state.pageSize);

  let pageBtns = "";
  if (totalPages > 1) {
    pageBtns += `<button type="button" class="page-btn" data-page="${state.page - 1}" ${state.page <= 1 ? "disabled" : ""}>← Anterior</button>`;
    for (let p = 1; p <= totalPages; p++) {
      if (p === 1 || p === totalPages || Math.abs(p - state.page) <= 2) {
        pageBtns += `<button type="button" class="page-btn ${p === state.page ? "active" : ""}" data-page="${p}">${p}</button>`;
      } else if (Math.abs(p - state.page) === 3) {
        pageBtns += `<span style="padding:0 4px;color:#6B7280">…</span>`;
      }
    }
    pageBtns += `<button type="button" class="page-btn" data-page="${state.page + 1}" ${state.page >= totalPages ? "disabled" : ""}>Próxima →</button>`;
  }

  bar.innerHTML = `
    <div style="font-size:13px;color:#4B5563;">
      Exibindo <strong class="mono">${start}–${end}</strong> de <strong class="mono">${totalItems}</strong> peças
    </div>
    <div class="pagination-controls">
      ${pageBtns}
      <select id="pageSizeSelect" class="select-input select-sm" style="margin-left:6px;" aria-label="Itens por página">
        <option value="24" ${state.pageSize === 24 ? "selected" : ""}>24 / pág.</option>
        <option value="48" ${state.pageSize === 48 ? "selected" : ""}>48 / pág.</option>
        <option value="100" ${state.pageSize === 100 ? "selected" : ""}>100 / pág.</option>
      </select>
    </div>
  `;

  bar.querySelectorAll("[data-page]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = parseInt(btn.dataset.page, 10);
      if (target >= 1 && target <= totalPages) {
        state.page = target;
        renderCatalog();
        window.scrollTo({ top: 140, behavior: "smooth" });
      }
    });
  });

  $("pageSizeSelect").addEventListener("change", (e) => {
    state.pageSize = parseInt(e.target.value, 10);
    state.page = 1;
    renderCatalog();
  });
}

function renderGridView(container, list) {
  const showPrices = state.settings.showPricesToPublic || state.isAdmin;

  container.innerHTML = list
    .map((part) => {
      const topSpecs = Object.entries(part.specs || {}).slice(0, 2);
      const margin = calcMarginPct(part.costPrice, part.salePrice);
      return `
        <article class="part-card" data-id="${part.id}">
          <div class="card-visual-wrap" data-action="detail" data-id="${part.id}">
            ${renderPartVisual(part, "card-visual")}
          </div>
          <div class="card-body">
            <div class="card-top-row">
              <span class="sku-chip">${escapeHtml(part.sku)}</span>
              ${stockBadgeHtml(part.stock)}
            </div>
            <h3 class="card-title" data-action="detail" data-id="${part.id}">${escapeHtml(part.name)}</h3>
            <div class="card-brand">${escapeHtml(part.brand)} · ${escapeHtml(getCategoryName(part.category))}</div>

            ${
              topSpecs.length
                ? `<div class="card-specs-preview">
                    ${topSpecs
                      .map(
                        ([k, v]) =>
                          `<div class="spec-line"><span>${escapeHtml(k)}:</span><strong>${escapeHtml(v)}</strong></div>`
                      )
                      .join("")}
                  </div>`
                : ""
            }

            <div class="card-price-block">
              ${
                showPrices && part.salePrice > 0
                  ? `<span class="price-main">${formatBRL(part.salePrice)}</span><span class="price-unit">/ ${escapeHtml(
                      part.unit || "UN"
                    )}</span>`
                  : `<span class="price-consult">Preço sob consulta</span>`
              }
            </div>

            ${
              state.isAdmin
                ? `
                <div class="adm-card-strip">
                  <div class="adm-card-meta">
                    <span>Custo: ${formatBRL(part.costPrice)}</span>
                    <span class="adm-margin-tag">Margem: ${margin.toFixed(1)}%</span>
                  </div>
                  <div class="adm-inline-edit">
                    <input type="number" step="0.01" min="0" value="${Number(part.salePrice).toFixed(
                      2
                    )}" data-inline-price="${part.id}" aria-label="Alterar preço de venda" />
                    <button type="button" class="btn btn-amber btn-xs" data-action="save-inline" data-id="${part.id}">Salvar</button>
                    <button type="button" class="btn btn-adm-ghost btn-xs" data-action="edit-part" data-id="${part.id}" title="Editar foto, especificações e detalhes">Editar</button>
                  </div>
                </div>
              `
                : ""
            }

            <div class="card-actions">
              <button type="button" class="btn btn-outline btn-sm" data-action="detail" data-id="${part.id}">Ficha Técnica</button>
              <button type="button" class="btn btn-primary btn-sm" data-action="add-quote" data-id="${part.id}">+ Orçamento</button>
            </div>
          </div>
        </article>
      `;
    })
    .join("");

  bindCatalogActions(container);
}

function renderTableView(container, list) {
  const showPrices = state.settings.showPricesToPublic || state.isAdmin;

  container.innerHTML = `
    <table class="tech-table">
      <thead>
        <tr>
          <th>Foto</th>
          <th>Código SP / OEM</th>
          <th>Descrição &amp; Marca</th>
          <th>Estoque</th>
          ${state.isAdmin ? "<th>Custo (R$)</th><th>Margem</th>" : ""}
          <th>Preço Venda</th>
          <th>Ações</th>
        </tr>
      </thead>
      <tbody>
        ${list
          .map((part) => {
            const margin = calcMarginPct(part.costPrice, part.salePrice);
            return `
              <tr>
                <td>
                  <div class="table-thumb" data-action="detail" data-id="${part.id}">
                    ${
                      part.imageUrl
                        ? `<img src="${escapeHtml(part.imageUrl)}" alt="" loading="lazy" />`
                        : renderPartVisual(part, "mini-svg").replace(/<span class="blueprint-tag">.*?<\/span>/, "")
                    }
                  </div>
                </td>
                <td>
                  <div class="sku-chip">${escapeHtml(part.sku)}</div>
                  <div style="font-size:11px;color:#6B7280;margin-top:3px;" class="mono">${escapeHtml(
                    (part.oemCodes || []).slice(0, 2).join(" · ")
                  )}</div>
                </td>
                <td>
                  <strong style="cursor:pointer" data-action="detail" data-id="${part.id}">${escapeHtml(part.name)}</strong>
                  <div style="font-size:12px;color:#6B7280">${escapeHtml(part.brand)} · ${escapeHtml(
                    getCategoryName(part.category)
                  )}</div>
                </td>
                <td>${stockBadgeHtml(part.stock)}</td>
                ${
                  state.isAdmin
                    ? `
                    <td>
                      <input type="number" step="0.01" min="0" class="table-price-input" value="${Number(
                        part.costPrice
                      ).toFixed(2)}" data-inline-cost="${part.id}" />
                    </td>
                    <td class="mono" style="font-weight:700;color:#000AA1">${margin.toFixed(1)}%</td>
                  `
                    : ""
                }
                <td>
                  ${
                    state.isAdmin
                      ? `<input type="number" step="0.01" min="0" class="table-price-input" value="${Number(
                          part.salePrice
                        ).toFixed(2)}" data-inline-price="${part.id}" />`
                      : showPrices && part.salePrice > 0
                      ? `<strong class="mono">${formatBRL(part.salePrice)}</strong>`
                      : `<span class="price-consult">Sob consulta</span>`
                  }
                </td>
                <td>
                  <div style="display:flex;gap:6px;">
                    ${
                      state.isAdmin
                        ? `<button type="button" class="btn btn-amber btn-xs" data-action="save-inline" data-id="${part.id}">Salvar</button>
                           <button type="button" class="btn btn-outline btn-xs" data-action="edit-part" data-id="${part.id}">Editar</button>`
                        : `<button type="button" class="btn btn-outline btn-xs" data-action="detail" data-id="${part.id}">Specs</button>
                           <button type="button" class="btn btn-primary btn-xs" data-action="add-quote" data-id="${part.id}">+ Orç.</button>`
                    }
                  </div>
                </td>
              </tr>
            `;
          })
          .join("")}
      </tbody>
    </table>
  `;

  bindCatalogActions(container);
}

function bindCatalogActions(container) {
  container.querySelectorAll("[data-action='detail']").forEach((el) => {
    el.addEventListener("click", () => openPartDetail(el.dataset.id));
  });
  container.querySelectorAll("[data-action='add-quote']").forEach((el) => {
    el.addEventListener("click", () => addToQuote(el.dataset.id, 1));
  });
  container.querySelectorAll("[data-action='edit-part']").forEach((el) => {
    el.addEventListener("click", () => openPartEditor(el.dataset.id));
  });
  container.querySelectorAll("[data-action='save-inline']").forEach((el) => {
    el.addEventListener("click", () => saveInlinePrice(el.dataset.id));
  });
  container.querySelectorAll("[data-inline-price]").forEach((input) => {
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        saveInlinePrice(input.dataset.inlinePrice);
      }
    });
  });
}

async function saveInlinePrice(partId) {
  const saleInput = document.querySelector(`[data-inline-price="${partId}"]`);
  const costInput = document.querySelector(`[data-inline-cost="${partId}"]`);
  const payload = { salePrice: Number(saleInput?.value || 0) };
  if (costInput) payload.costPrice = Number(costInput.value || 0);

  try {
    const res = await apiFetch(`/api/parts/${partId}`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    });
    const idx = state.parts.findIndex((p) => p.id === partId);
    if (idx !== -1) state.parts[idx] = res.part;
    renderAdminState();
    renderCatalog();
    showToast(`Preço de ${res.part.sku} atualizado para ${formatBRL(res.part.salePrice)}`);
  } catch (err) {
    showToast(`Erro ao salvar: ${err.message}`);
  }
}

// Modal management
function openModal(modalId) {
  closeAllModals();
  $("modalBackdrop").classList.remove("hidden");
  $(modalId).classList.remove("hidden");
}

function closeAllModals() {
  $("modalBackdrop").classList.add("hidden");
  document.querySelectorAll(".modal").forEach((m) => m.classList.add("hidden"));
  $("quoteDrawer").classList.add("hidden");
}

// 1. Part Detail Modal
function openPartDetail(partId) {
  const part = state.parts.find((p) => p.id === partId);
  if (!part) return;
  const showPrices = state.settings.showPricesToPublic || state.isAdmin;

  $("detailSku").textContent = part.sku;
  $("detailCategory").textContent = getCategoryName(part.category);

  const specsEntries = Object.entries(part.specs || {});
  const margin = calcMarginPct(part.costPrice, part.salePrice);

  $("detailBody").innerHTML = `
    <div>
      ${renderPartVisual(part, "card-visual detail-visual")}
      <div style="margin-top:12px;">
        <div style="font-size:11.5px;font-weight:800;color:#4B5563;text-transform:uppercase;margin-bottom:6px;">Códigos OEM / Equivalentes</div>
        <div class="oem-list">
          ${
            (part.oemCodes || []).length
              ? part.oemCodes.map((c) => `<span class="oem-tag">${escapeHtml(c)}</span>`).join("")
              : `<span class="muted-text">Sem referências adicionais</span>`
          }
        </div>
        <div style="font-size:11.5px;font-weight:800;color:#4B5563;text-transform:uppercase;margin-bottom:6px;">Equipamentos Compatíveis</div>
        <div class="model-list">
          ${
            (part.models || []).length
              ? part.models.map((m) => `<span class="model-tag">${escapeHtml(m)}</span>`).join("")
              : `<span class="muted-text">Consulte aplicação</span>`
          }
        </div>
      </div>
    </div>
    <div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:6px;">
        <span style="font-size:12.5px;font-weight:700;color:#6B7280;">${escapeHtml(part.brand)}</span>
        ${stockBadgeHtml(part.stock)}
      </div>
      <h2 class="detail-title">${escapeHtml(part.name)}</h2>
      <p class="detail-desc">${escapeHtml(part.description || "Peça técnica de reposição linha industrial Santos & Porto.")}</p>

      <div style="font-size:12px;font-weight:800;color:#000AA1;text-transform:uppercase;letter-spacing:0.05em;">Especificações Técnicas</div>
      <table class="specs-table">
        <tbody>
          ${
            specsEntries.length
              ? specsEntries
                  .map(([k, v]) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`)
                  .join("")
              : `<tr><th>Unidade</th><td>${escapeHtml(part.unit || "UN")}</td></tr>`
          }
        </tbody>
      </table>

      <div class="detail-buy-bar">
        <div>
          ${
            showPrices && part.salePrice > 0
              ? `<div class="price-main">${formatBRL(part.salePrice)} <span class="price-unit">/ ${escapeHtml(
                  part.unit || "UN"
                )}</span></div>`
              : `<div class="price-consult">Preço sob consulta</div>`
          }
          ${
            state.isAdmin
              ? `<div class="mono" style="font-size:11.5px;color:#4B5563;">Custo: ${formatBRL(
                  part.costPrice
                )} · Margem: ${margin.toFixed(1)}%</div>`
              : ""
          }
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          ${
            state.isAdmin
              ? `<button type="button" class="btn btn-amber btn-sm" id="btnDetailEdit">Editar no ADM</button>`
              : ""
          }
          <input id="detailQty" type="number" min="1" value="1" class="text-input mono" style="width:68px;height:40px;text-align:center;" />
          <button type="button" class="btn btn-primary" id="btnDetailAddQuote">+ Adicionar</button>
        </div>
      </div>
    </div>
  `;

  $("btnDetailAddQuote").addEventListener("click", () => {
    const qty = Math.max(1, parseInt($("detailQty").value || "1", 10));
    addToQuote(part.id, qty);
    closeAllModals();
  });

  const editBtn = $("btnDetailEdit");
  if (editBtn) {
    editBtn.addEventListener("click", () => openPartEditor(part.id));
  }

  openModal("partDetailModal");
}

// 2. Quote Cart
function persistQuote() {
  localStorage.setItem("sp_quote_v1", JSON.stringify(state.quote));
  renderQuoteBadge();
}

function renderQuoteBadge() {
  const totalQty = state.quote.reduce((sum, item) => sum + item.qty, 0);
  $("quoteBadge").textContent = String(totalQty);
}

function addToQuote(partId, qty = 1) {
  const part = state.parts.find((p) => p.id === partId);
  if (!part) return;
  const existing = state.quote.find((i) => i.partId === partId);
  if (existing) existing.qty += qty;
  else state.quote.push({ partId, qty });
  persistQuote();
  showToast(`${part.sku} adicionado ao orçamento (${qty}x)`);
}

function openQuoteDrawer() {
  closeAllModals();
  $("modalBackdrop").classList.remove("hidden");
  $("quoteDrawer").classList.remove("hidden");
  renderQuoteDrawer();
}

function renderQuoteDrawer() {
  const body = $("quoteItems");
  const showPrices = state.settings.showPricesToPublic || state.isAdmin;
  let total = 0;
  let totalItems = 0;

  if (!state.quote.length) {
    body.innerHTML = `<div class="empty-state" style="padding:32px 16px;"><h3>Orçamento vazio</h3><p>Adicione peças pelo catálogo ou use "Colar Lista".</p></div>`;
    $("drawerSubtitle").textContent = "0 itens selecionados";
    $("quoteTotalValue").textContent = formatBRL(0);
    return;
  }

  body.innerHTML = state.quote
    .map((item) => {
      const part = state.parts.find((p) => p.id === item.partId);
      if (!part) return "";
      const lineTotal = part.salePrice * item.qty;
      total += lineTotal;
      totalItems += item.qty;
      return `
        <div class="quote-item">
          <div class="quote-item-top">
            <div>
              <span class="sku-chip">${escapeHtml(part.sku)}</span>
              <div style="font-weight:700;font-size:13.5px;margin-top:4px;">${escapeHtml(part.name)}</div>
            </div>
            <button type="button" class="icon-btn" style="width:26px;height:26px;font-size:15px;" data-qremove="${part.id}">×</button>
          </div>
          <div class="quote-item-bottom">
            <div class="qty-control">
              <button type="button" data-qdec="${part.id}">−</button>
              <span>${item.qty}</span>
              <button type="button" data-qinc="${part.id}">+</button>
            </div>
            <strong class="mono">${showPrices ? formatBRL(lineTotal) : "Sob consulta"}</strong>
          </div>
        </div>
      `;
    })
    .join("");

  $("drawerSubtitle").textContent = `${totalItems} unidade(s) · ${state.quote.length} código(s)`;
  $("quoteTotalValue").textContent = showPrices ? formatBRL(total) : "Sob consulta";

  body.querySelectorAll("[data-qinc]").forEach((b) =>
    b.addEventListener("click", () => {
      const it = state.quote.find((i) => i.partId === b.dataset.qinc);
      if (it) it.qty += 1;
      persistQuote();
      renderQuoteDrawer();
    })
  );
  body.querySelectorAll("[data-qdec]").forEach((b) =>
    b.addEventListener("click", () => {
      const it = state.quote.find((i) => i.partId === b.dataset.qdec);
      if (it) {
        it.qty -= 1;
        if (it.qty <= 0) state.quote = state.quote.filter((x) => x.partId !== b.dataset.qdec);
      }
      persistQuote();
      renderQuoteDrawer();
    })
  );
  body.querySelectorAll("[data-qremove]").forEach((b) =>
    b.addEventListener("click", () => {
      state.quote = state.quote.filter((x) => x.partId !== b.dataset.qremove);
      persistQuote();
      renderQuoteDrawer();
    })
  );
}

function sendWhatsappQuote() {
  if (!state.quote.length) return showToast("Adicione pelo menos uma peça ao orçamento.");
  const clientName = $("quoteClientName").value.trim();
  const clientDoc = $("quoteClientDoc").value.trim();
  const showPrices = state.settings.showPricesToPublic || state.isAdmin;

  let lines = ["*SOLICITAÇÃO DE ORÇAMENTO — SANTOS & PORTO PEÇAS*", ""];
  if (clientName) lines.push(`*Cliente/Empresa:* ${clientName}`);
  if (clientDoc) lines.push(`*CNPJ / Equipamento:* ${clientDoc}`);
  if (clientName || clientDoc) lines.push("");

  let total = 0;
  state.quote.forEach((item, i) => {
    const p = state.parts.find((x) => x.id === item.partId);
    if (!p) return;
    const sub = p.salePrice * item.qty;
    total += sub;
    lines.push(
      `${i + 1}. *${p.sku}* — ${p.name} | Qtd: *${item.qty} ${p.unit || "UN"}*${
        showPrices ? ` | ${formatBRL(sub)}` : ""
      }`
    );
  });

  if (showPrices) {
    lines.push("", `*Total Estimado:* ${formatBRL(total)}`);
  }
  lines.push("", "_Enviado pelo Portal Técnico de Peças Santos & Porto._");

  const url = `https://wa.me/${state.settings.whatsapp || "5512991698679"}?text=${encodeURIComponent(
    lines.join("\n")
  )}`;
  window.open(url, "_blank", "noopener,noreferrer");
}

function printQuote() {
  if (!state.quote.length) return showToast("Orçamento vazio.");
  const clientName = $("quoteClientName").value.trim() || "Cliente";
  const clientDoc = $("quoteClientDoc").value.trim() || "—";
  const showPrices = state.settings.showPricesToPublic || state.isAdmin;
  let total = 0;

  const rows = state.quote
    .map((item) => {
      const p = state.parts.find((x) => x.id === item.partId);
      if (!p) return "";
      const sub = p.salePrice * item.qty;
      total += sub;
      return `<tr>
        <td style="font-family:monospace;font-weight:700">${escapeHtml(p.sku)}</td>
        <td>${escapeHtml(p.name)}<br/><small style="color:#666">${escapeHtml(p.brand)}</small></td>
        <td style="text-align:center">${item.qty} ${escapeHtml(p.unit || "UN")}</td>
        <td style="text-align:right">${showPrices ? formatBRL(p.salePrice) : "Sob consulta"}</td>
        <td style="text-align:right;font-weight:700">${showPrices ? formatBRL(sub) : "Sob consulta"}</td>
      </tr>`;
    })
    .join("");

  const win = window.open("", "_blank");
  win.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><title>Orçamento Santos & Porto</title>
    <style>
      body{font-family:Arial,sans-serif;padding:28px;color:#111}
      .head{display:flex;justify-content:space-between;align-items:center;border-bottom:3px solid #000AA1;padding-bottom:14px;margin-bottom:18px}
      img{height:44px}
      table{width:100%;border-collapse:collapse;margin-top:16px;font-size:13px}
      th,td{border:1px solid #ddd;padding:8px 10px}
      th{background:#060D45;color:#fff;text-align:left}
      .tot{text-align:right;font-size:18px;margin-top:16px;font-weight:800;color:#000AA1}
    </style></head><body>
    <div class="head">
      <img src="${location.origin}/brand/logo-santos-e-porto.png" alt="Santos & Porto" />
      <div style="text-align:right;font-size:12px">
        <strong>Grupo Santos &amp; Porto · Peças</strong><br/>
        ${escapeHtml(state.settings.phoneDisplay || "")} · WhatsApp ${escapeHtml(state.settings.whatsappDisplay || "")}<br/>
        Data: ${new Date().toLocaleDateString("pt-BR")}
      </div>
    </div>
    <div><strong>Cliente:</strong> ${escapeHtml(clientName)} &nbsp;|&nbsp; <strong>Ref / Equipamento:</strong> ${escapeHtml(clientDoc)}</div>
    <table><thead><tr><th>Código</th><th>Descrição</th><th>Qtd</th><th>Unitário</th><th>Subtotal</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="tot">Total Estimado: ${showPrices ? formatBRL(total) : "Sob Consulta"}</div>
    <script>window.onload=()=>window.print();</script>
  </body></html>`);
  win.document.close();
}

// 3. Paste Bulk List
function processPasteList() {
  const raw = $("pasteListInput").value.trim();
  if (!raw) return;
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const matched = [];
  const unmatched = [];

  for (const line of lines) {
    const parts = line.split(/[\s,;|\t]+/).filter(Boolean);
    const code = (parts[0] || "").toLowerCase();
    const qty = Math.max(1, parseInt(parts[1] || "1", 10) || 1);
    const found = state.parts.find(
      (p) =>
        p.sku.toLowerCase() === code ||
        (p.oemCodes || []).some((o) => o.toLowerCase() === code) ||
        p.sku.toLowerCase().includes(code)
    );
    if (found) matched.push({ part: found, qty });
    else unmatched.push(line);
  }

  state.pastedMatches = matched;
  const preview = $("pastePreview");
  preview.classList.remove("hidden");
  preview.innerHTML = `
    <div><strong>${matched.length}</strong> código(s) encontrado(s) · <strong>${unmatched.length}</strong> não localizado(s)</div>
    <ul style="margin:8px 0 0 18px;padding:0;">
      ${matched
        .map((m) => `<li><strong class="mono">${escapeHtml(m.part.sku)}</strong> (${m.qty}x) — ${escapeHtml(m.part.name)}</li>`)
        .join("")}
      ${unmatched
        .map((u) => `<li style="color:#DC2626">Não encontrado: <span class="mono">${escapeHtml(u)}</span></li>`)
        .join("")}
    </ul>
  `;
  $("btnAddPastedToQuote").classList.toggle("hidden", matched.length === 0);
}

// 4. ADM Part Editor
function populateCategorySelect(selectId, includeAll = false) {
  const el = $(selectId);
  el.innerHTML =
    (includeAll ? `<option value="all">Todo o catálogo (${state.parts.length} peças)</option>` : "") +
    state.categories.map((c) => `<option value="${c.slug}">${escapeHtml(c.name)}</option>`).join("");
}

function addSpecRow(key = "", val = "") {
  const row = document.createElement("div");
  row.className = "spec-edit-row";
  row.innerHTML = `
    <input type="text" class="text-input input-sm spec-k" placeholder="Ex: Pressão Máxima" value="${escapeHtml(key)}" />
    <input type="text" class="text-input input-sm spec-v" placeholder="Ex: 210 bar" value="${escapeHtml(val)}" />
    <button type="button" class="icon-btn" style="height:34px;" title="Remover linha">×</button>
  `;
  row.querySelector("button").addEventListener("click", () => row.remove());
  $("specsEditorList").appendChild(row);
}

function renderEditImagePreview(url) {
  const box = $("editImagePreview");
  if (!url) {
    box.classList.add("hidden");
    box.innerHTML = "";
    return;
  }
  box.classList.remove("hidden");
  box.innerHTML = `
    <img src="${escapeHtml(url)}" alt="Prévia" />
    <div style="font-size:12px;color:#4B5563;word-break:break-all;">${escapeHtml(url)}</div>
  `;
}

function openPartEditor(partId = null) {
  populateCategorySelect("editCategory", false);
  const part = partId ? state.parts.find((p) => p.id === partId) : null;
  $("partEditorTitle").textContent = part ? `Editar Peça · ${part.sku}` : "Cadastrar Nova Peça";
  $("editPartId").value = part ? part.id : "";
  $("editSku").value = part ? part.sku : "";
  $("editCategory").value = part ? part.category : "motor";
  $("editName").value = part ? part.name : "";
  $("editBrand").value = part ? part.brand : "Santos & Porto / OEM";
  $("editStock").value = part ? part.stock : 1;
  $("editUnit").value = part ? part.unit || "UN" : "UN";

  const cost = part ? Number(part.costPrice || 0) : 0;
  const sale = part ? Number(part.salePrice || 0) : 0;
  const margin = cost > 0 ? calcMarginPct(cost, sale) : Number(state.settings.defaultMarginPct || 35);

  $("editCostPrice").value = cost.toFixed(2);
  $("editMarginPct").value = margin.toFixed(1);
  $("editSalePrice").value = sale.toFixed(2);
  $("editOemCodes").value = part ? (part.oemCodes || []).join(", ") : "";
  $("editModels").value = part ? (part.models || []).join(", ") : "";
  $("editImageUrl").value = part ? part.imageUrl || "" : "";
  $("editDescription").value = part ? part.description || "" : "";
  renderEditImagePreview(part ? part.imageUrl : "");

  $("specsEditorList").innerHTML = "";
  const specs = part ? Object.entries(part.specs || {}) : [["Aplicação", ""], ["Garantia", "6 meses"]];
  specs.forEach(([k, v]) => addSpecRow(k, v));

  $("btnDeletePart").classList.toggle("hidden", !part);
  openModal("partEditorModal");
}

async function handleSavePart(e) {
  e.preventDefault();
  const id = $("editPartId").value.trim();
  const specs = {};
  $("specsEditorList")
    .querySelectorAll(".spec-edit-row")
    .forEach((row) => {
      const k = row.querySelector(".spec-k").value.trim();
      const v = row.querySelector(".spec-v").value.trim();
      if (k && v) specs[k] = v;
    });

  const payload = {
    sku: $("editSku").value.trim().toUpperCase(),
    category: $("editCategory").value,
    name: $("editName").value.trim(),
    brand: $("editBrand").value.trim(),
    stock: parseInt($("editStock").value || "0", 10),
    unit: $("editUnit").value.trim().toUpperCase() || "UN",
    costPrice: Number($("editCostPrice").value || 0),
    salePrice: Number($("editSalePrice").value || 0),
    oemCodes: $("editOemCodes")
      .value.split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    models: $("editModels")
      .value.split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    imageUrl: $("editImageUrl").value.trim(),
    description: $("editDescription").value.trim(),
    specs
  };

  try {
    if (id) {
      const res = await apiFetch(`/api/parts/${id}`, { method: "PATCH", body: JSON.stringify(payload) });
      const idx = state.parts.findIndex((p) => p.id === id);
      if (idx !== -1) state.parts[idx] = res.part;
      showToast(`Peça ${res.part.sku} atualizada com sucesso!`);
    } else {
      const res = await apiFetch("/api/parts", { method: "POST", body: JSON.stringify(payload) });
      state.parts.unshift(res.part);
      showToast(`Peça ${res.part.sku} cadastrada!`);
    }
    populateBrandFilter();
    renderAll();
    closeAllModals();
  } catch (err) {
    showToast(`Erro ao salvar: ${err.message}`);
  }
}

async function handleDeletePart() {
  const id = $("editPartId").value.trim();
  if (!id) return;
  if (!confirm("Deseja realmente excluir esta peça do catálogo?")) return;
  try {
    await apiFetch(`/api/parts/${id}`, { method: "DELETE" });
    state.parts = state.parts.filter((p) => p.id !== id);
    populateBrandFilter();
    renderAll();
    closeAllModals();
    showToast("Peça excluída do catálogo.");
  } catch (err) {
    showToast(`Erro ao excluir: ${err.message}`);
  }
}

// 5. CSV / JSON Export & Import
function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

function exportCsv() {
  const header = "sku;name;category;brand;costPrice;salePrice;stock;unit;oemCodes;models;imageUrl;description";
  const rows = state.parts.map((p) =>
    [
      p.sku,
      p.name,
      p.category,
      p.brand,
      p.costPrice,
      p.salePrice,
      p.stock,
      p.unit || "UN",
      (p.oemCodes || []).join("|"),
      (p.models || []).join("|"),
      p.imageUrl || "",
      (p.description || "").replace(/[\r\n;]+/g, " ")
    ]
      .map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`)
      .join(";")
  );
  downloadFile("catalogo-santos-e-porto.csv", "\uFEFF" + [header, ...rows].join("\n"), "text/csv;charset=utf-8");
}

function parseCsvText(text) {
  const clean = text.replace(/^\uFEFF/, "").trim();
  const lines = clean.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];
  const sep = lines[0].includes(";") ? ";" : ",";
  const headers = lines[0].split(sep).map((h) => h.replace(/^"|"$/g, "").trim());

  return lines.slice(1).map((line) => {
    const cols = line.split(sep).map((c) => c.replace(/^"|"$/g, "").replace(/""/g, '"').trim());
    const obj = {};
    headers.forEach((h, i) => (obj[h] = cols[i] || ""));
    return {
      sku: obj.sku || obj.codigo || obj.SKU || "",
      name: obj.name || obj.nome || obj.descricao || "Peça Importada",
      category: obj.category || obj.categoria || "outras",
      brand: obj.brand || obj.marca || "Multimarcas",
      costPrice: parseFloat(String(obj.costPrice || obj.custo || "0").replace(",", ".")) || 0,
      salePrice: parseFloat(String(obj.salePrice || obj.preco || "0").replace(",", ".")) || 0,
      stock: parseInt(obj.stock || obj.estoque || "1", 10) || 0,
      unit: obj.unit || obj.unidade || "UN",
      oemCodes: (obj.oemCodes || obj.oem || "").split(/[|,]/).map((s) => s.trim()).filter(Boolean),
      models: (obj.models || obj.modelos || "").split(/[|,]/).map((s) => s.trim()).filter(Boolean),
      imageUrl: obj.imageUrl || obj.imagem || "",
      description: obj.description || obj.detalhes || ""
    };
  });
}

async function handleImportFile(file) {
  if (!file) return;
  const text = await file.text();
  let incoming = [];
  if (file.name.toLowerCase().endsWith(".json")) {
    const parsed = JSON.parse(text);
    incoming = Array.isArray(parsed) ? parsed : parsed.parts || [];
  } else {
    incoming = parseCsvText(text);
  }
  if (!incoming.length) {
    showToast("Nenhuma peça válida encontrada no arquivo.");
    return;
  }

  const marginPct = Number($("importMargin").value || 0);
  const mode = $("importMode").value;
  try {
    const res = await apiFetch("/api/import", {
      method: "POST",
      body: JSON.stringify({ parts: incoming, mode, applyMarginPct: marginPct })
    });
    state.parts = res.parts;
    populateBrandFilter();
    renderAll();
    const fb = $("importFeedback");
    fb.classList.remove("hidden");
    fb.textContent = `Importação concluída: ${res.added} peça(s) adicionada(s), ${res.updated} atualizada(s).`;
    showToast("Catálogo importado com sucesso!");
  } catch (err) {
    showToast(`Erro na importação: ${err.message}`);
  }
}

// Wire all UI events
function bindEvents() {
  $("globalSearch").addEventListener("input", (e) => {
    state.searchQuery = e.target.value;
    state.page = 1;
    $("btnClearSearch").classList.toggle("hidden", !state.searchQuery);
    renderCatalog();
  });

  $("btnClearSearch").addEventListener("click", () => {
    state.searchQuery = "";
    state.page = 1;
    $("globalSearch").value = "";
    $("btnClearSearch").classList.add("hidden");
    renderCatalog();
  });

  $("btnHome").addEventListener("click", (e) => {
    e.preventDefault();
    state.activeCategory = "all";
    state.activeBrand = "all";
    state.quickBrand = "all";
    state.inStockOnly = false;
    state.searchQuery = "";
    state.page = 1;
    $("globalSearch").value = "";
    $("brandFilter").value = "all";
    $("inStockOnly").checked = false;
    document.querySelectorAll(".qbrand-btn").forEach((b) => b.classList.toggle("active", b.dataset.qbrand === "all"));
    renderAll();
  });

  document.querySelectorAll(".qbrand-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.quickBrand = btn.dataset.qbrand;
      state.page = 1;
      document.querySelectorAll(".qbrand-btn").forEach((b) => b.classList.toggle("active", b === btn));
      renderCatalog();
    });
  });

  $("brandFilter").addEventListener("change", (e) => {
    state.activeBrand = e.target.value;
    state.page = 1;
    renderCatalog();
  });

  $("inStockOnly").addEventListener("change", (e) => {
    state.inStockOnly = e.target.checked;
    state.page = 1;
    renderCatalog();
  });

  $("sortSelect").addEventListener("change", (e) => {
    state.sortBy = e.target.value;
    state.page = 1;
    renderCatalog();
  });

  $("activeCategoryPill").addEventListener("click", () => {
    state.activeCategory = "all";
    renderCategories();
    renderCatalog();
  });

  $("btnResetFilters").addEventListener("click", () => $("btnHome").click());

  $("btnViewGrid").addEventListener("click", () => {
    state.viewMode = "grid";
    $("btnViewGrid").classList.add("active");
    $("btnViewTable").classList.remove("active");
    renderCatalog();
  });

  $("btnViewTable").addEventListener("click", () => {
    state.viewMode = "table";
    $("btnViewTable").classList.add("active");
    $("btnViewGrid").classList.remove("active");
    renderCatalog();
  });

  $("btnMobileFilters").addEventListener("click", () => $("sidebar").classList.add("open"));
  $("btnCloseSidebar").addEventListener("click", () => $("sidebar").classList.remove("open"));

  // Modals close
  $("modalBackdrop").addEventListener("click", closeAllModals);
  document.querySelectorAll("[data-close]").forEach((btn) => btn.addEventListener("click", closeAllModals));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeAllModals();
  });

  // Quote Drawer
  $("btnOpenQuote").addEventListener("click", openQuoteDrawer);
  $("btnCloseQuote").addEventListener("click", closeAllModals);
  $("btnSendWhatsappQuote").addEventListener("click", sendWhatsappQuote);
  $("btnPrintQuote").addEventListener("click", printQuote);
  $("btnClearQuote").addEventListener("click", () => {
    state.quote = [];
    persistQuote();
    renderQuoteDrawer();
  });

  // Paste List
  $("btnPasteList").addEventListener("click", () => {
    $("pastePreview").classList.add("hidden");
    $("btnAddPastedToQuote").classList.add("hidden");
    openModal("pasteListModal");
  });
  $("btnProcessPaste").addEventListener("click", processPasteList);
  $("btnAddPastedToQuote").addEventListener("click", () => {
    state.pastedMatches.forEach((m) => addToQuote(m.part.id, m.qty));
    closeAllModals();
    openQuoteDrawer();
  });

  // ADM Toggle & Login
  $("btnAdminToggle").addEventListener("click", () => {
    if (state.isAdmin) {
      state.isAdmin = false;
      sessionStorage.removeItem("sp_adm_active");
      sessionStorage.removeItem("sp_adm_pin");
      renderAll();
      showToast("Modo ADM encerrado.");
    } else {
      $("admPinInput").value = "";
      $("admLoginError").classList.add("hidden");
      openModal("admLoginModal");
      setTimeout(() => $("admPinInput").focus(), 60);
    }
  });

  $("admLoginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const entered = $("admPinInput").value.trim();
    if (!entered) {
      $("admLoginError").classList.remove("hidden");
      return;
    }
    try {
      const res = await fetch("/api/admin-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: entered })
      });
      if (!res.ok) throw new Error("PIN inválido");
      state.isAdmin = true;
      sessionStorage.setItem("sp_adm_active", "1");
      sessionStorage.setItem("sp_adm_pin", entered);
      closeAllModals();
      renderAll();
      showToast("Modo ADM ativado! Você já pode editar preços, margens e peças.");
    } catch {
      $("admLoginError").classList.remove("hidden");
    }
  });

  $("btnAdmExit").addEventListener("click", () => {
    state.isAdmin = false;
    sessionStorage.removeItem("sp_adm_active");
      sessionStorage.removeItem("sp_adm_pin");
    renderAll();
    showToast("Modo ADM encerrado.");
  });

  // ADM New Part & Editor pricing calculator
  $("btnAdmNewPart").addEventListener("click", () => openPartEditor(null));
  $("btnAddSpecRow").addEventListener("click", () => addSpecRow("", ""));
  $("partEditorForm").addEventListener("submit", handleSavePart);
  $("btnDeletePart").addEventListener("click", handleDeletePart);

  $("editCostPrice").addEventListener("input", () => {
    const cost = Number($("editCostPrice").value || 0);
    const margin = Number($("editMarginPct").value || 0);
    if (cost > 0) $("editSalePrice").value = (cost * (1 + margin / 100)).toFixed(2);
  });

  $("editMarginPct").addEventListener("input", () => {
    const cost = Number($("editCostPrice").value || 0);
    const margin = Number($("editMarginPct").value || 0);
    if (cost > 0) $("editSalePrice").value = (cost * (1 + margin / 100)).toFixed(2);
  });

  $("editSalePrice").addEventListener("input", () => {
    const cost = Number($("editCostPrice").value || 0);
    const sale = Number($("editSalePrice").value || 0);
    if (cost > 0) $("editMarginPct").value = calcMarginPct(cost, sale).toFixed(1);
  });

  $("editImageUrl").addEventListener("input", (e) => renderEditImagePreview(e.target.value.trim()));

  $("editImageFile").addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await apiFetch("/api/upload-image", {
          method: "POST",
          body: JSON.stringify({ dataUrl: reader.result })
        });
        $("editImageUrl").value = res.imageUrl;
        renderEditImagePreview(res.imageUrl);
        showToast("Foto enviada e salva no servidor!");
      } catch (err) {
        showToast(`Erro ao enviar foto: ${err.message}`);
      }
    };
    reader.readAsDataURL(file);
  });

  // ADM Bulk Markup
  $("btnAdmBulkMarkup").addEventListener("click", () => {
    populateCategorySelect("bulkCategory", true);
    $("bulkPercent").value = state.settings.defaultMarginPct || 35;
    openModal("bulkMarkupModal");
  });

  $("bulkMarkupForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const res = await apiFetch("/api/bulk-markup", {
        method: "POST",
        body: JSON.stringify({
          category: $("bulkCategory").value,
          mode: $("bulkMode").value,
          percent: Number($("bulkPercent").value || 0)
        })
      });
      state.parts = res.parts;
      renderAll();
      closeAllModals();
      showToast(`Reajuste aplicado em ${res.updated} peça(s)!`);
    } catch (err) {
      showToast(`Erro no reajuste: ${err.message}`);
    }
  });

  // ADM Import / Export
  $("btnAdmImportExport").addEventListener("click", () => {
    $("importMargin").value = state.settings.defaultMarginPct || 35;
    $("importFeedback").classList.add("hidden");
    openModal("importExportModal");
  });

  $("btnExportCsv").addEventListener("click", exportCsv);
  $("btnExportJson").addEventListener("click", () =>
    downloadFile("catalogo-santos-e-porto.json", JSON.stringify(state.parts, null, 2), "application/json")
  );
  $("btnDownloadCsvTemplate").addEventListener("click", () => {
    const tpl =
      "sku;name;category;brand;costPrice;salePrice;stock;unit;oemCodes;models;imageUrl;description\n" +
      '"SP-EX-001";"Filtro de Óleo Exemplo";"filtros";"Hangcha";45.00;65.00;10;"UN";"OEM-123|OEM-456";"Hangcha CPCD25|Toyota 8FG25";"";"Filtro blindado de alta eficiência"';
    downloadFile("modelo-importacao-santos-e-porto.csv", "\uFEFF" + tpl, "text/csv;charset=utf-8");
  });
  $("importFileInput").addEventListener("change", (e) => {
    handleImportFile(e.target.files?.[0]);
    e.target.value = "";
  });

  // ADM Settings
  $("btnAdmSettings").addEventListener("click", () => {
    const s = state.settings;
    $("setWhatsapp").value = s.whatsapp || "";
    $("setWhatsappDisplay").value = s.whatsappDisplay || "";
    $("setDefaultMargin").value = s.defaultMarginPct ?? 35;
    $("setShowPrices").checked = s.showPricesToPublic !== false;
    $("setAdminPin").value = "";
    openModal("admSettingsModal");
  });

  $("admSettingsForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const res = await apiFetch("/api/settings", {
        method: "POST",
        body: JSON.stringify({
          whatsapp: $("setWhatsapp").value.trim(),
          whatsappDisplay: $("setWhatsappDisplay").value.trim(),
          defaultMarginPct: Number($("setDefaultMargin").value || 35),
          showPricesToPublic: $("setShowPrices").checked,
                  })
      });
      state.settings = res.settings;
      applySettingsToUI();
      renderAll();
      closeAllModals();
      showToast("Configurações salvas!");
    } catch (err) {
      showToast(`Erro ao salvar configurações: ${err.message}`);
    }
  });
}

// Init
bindEvents();
loadCatalog().catch((err) => {
  console.error(err);
  showToast("Erro ao carregar catálogo do servidor.");
});
