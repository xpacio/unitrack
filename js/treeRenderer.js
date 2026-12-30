import { CARPETAS_POR_TIPO, normalizarNombreCarpeta } from './helpers.js';

export class TreeRenderer {
  constructor(store, allowedTypes = null, itemFilter = null) {
    this.store = store;
    this.allowedTypes = allowedTypes ? new Set(allowedTypes) : null;
    this.itemFilter = itemFilter;
    this._expanded = new Set();
    this._childrenByParent = new Map();
  }

  _permitido(item) {
    return (!this.allowedTypes || this.allowedTypes.has(item.type))
      && (!this.itemFilter || this.itemFilter(item));
  }

  // Una carpeta solo aparece en la vista si está vacía o contiene algún
  // elemento del tipo de la vista (directo o en subcarpetas).
  _carpetaConContenido(item) {
    return this.store.getChildren(item.id).some(hijo => {
      if (hijo.type === 'carpeta') return this._carpetaConContenido(hijo);
      return this._permitido(hijo);
    });
  }

  _esCarpetaDeOtroTipo(item) {
    if (!this.allowedTypes) return false;
    const norm = normalizarNombreCarpeta(item.title);
    const entry = Object.entries(CARPETAS_POR_TIPO).find(([, nombre]) => normalizarNombreCarpeta(nombre) === norm);
    return !!entry && !this.allowedTypes.has(entry[0]);
  }

  _construirArbol() {
    const visibles = new Set();
    for (const item of this.store.items) {
      if (!this._permitido(item)) continue;
      if (item.type === 'carpeta' && this.allowedTypes) {
        if (this._esCarpetaDeOtroTipo(item)) continue;
        const hijos = this.store.getChildren(item.id);
        if (hijos.length > 0 && !this._carpetaConContenido(item)) continue;
      }
      visibles.add(item.id);
    }

    const childrenByParent = new Map();
    for (const item of this.store.items) {
      if (!visibles.has(item.id)) continue;
      // Un elemento visible cuyo padre está oculto en esta vista se cuelga de
      // su ancestro visible más cercano (o de la raíz).
      let parentId = item.parent_id || null;
      let saltos = 0;
      while (parentId && !visibles.has(parentId) && saltos++ < 100) {
        parentId = this.store.getById(parentId)?.parent_id || null;
      }
      if (parentId && !visibles.has(parentId)) parentId = null;
      if (!childrenByParent.has(parentId)) childrenByParent.set(parentId, []);
      childrenByParent.get(parentId).push(item);
    }
    return childrenByParent;
  }

  _renderNivel(childrenByParent, parentId, depth, renderRow, sortFn) {
    const children = [...(childrenByParent.get(parentId) || [])];
    if (!children.length) return '';

    const sorter = sortFn || ((a, b) => {
      if (a.type === 'carpeta' && b.type !== 'carpeta') return -1;
      if (a.type !== 'carpeta' && b.type === 'carpeta') return 1;
      return 0;
    });
    children.sort(sorter);

    let html = '';
    for (const item of children) {
      const isExpanded = this._expanded.has(item.id);
      const hasChildren = (childrenByParent.get(item.id)?.length || 0) > 0;
      html += `
        <div class="tree-node" data-id="${item.id}">
          ${renderRow(item, depth, isExpanded, hasChildren)}
          <div class="tree-children" style="display: ${isExpanded ? 'block' : 'none'}">
            ${this._renderNivel(childrenByParent, item.id, depth + 1, renderRow, sortFn)}
          </div>
        </div>`;
    }
    return html;
  }

  render(parentId = null, depth = 0, renderRow, sortFn) {
    this._childrenByParent = this._construirArbol();
    return this._renderNivel(this._childrenByParent, parentId, depth, renderRow, sortFn);
  }

  childCount(id) {
    return this._childrenByParent.get(id)?.length || 0;
  }

  setupToggle(treeEl) {
    treeEl.addEventListener('click', (e) => {
      const toggle = e.target.closest('.tree-toggle:not(.leaf)');
      if (!toggle) return;
      const node = toggle.closest('.tree-node');
      const childrenDiv = node.querySelector('.tree-children');
      if (!childrenDiv) return;
      const isHidden = childrenDiv.style.display === 'none';
      childrenDiv.style.display = isHidden ? 'block' : 'none';
      toggle.classList.toggle('expanded', isHidden);
      if (isHidden) this._expanded.add(node.dataset.id);
      else this._expanded.delete(node.dataset.id);
    });
  }

  expanded(id) {
    return this._expanded.has(id);
  }
}
