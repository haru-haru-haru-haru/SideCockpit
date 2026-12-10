import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AppWindow, ArrowLeft, ArrowRight, Edit3, Gamepad2, LayoutGrid, Plus, Search, Trash2, Upload, X } from 'lucide-react';
import { EmptyState } from '../components/EmptyState';
import { LauncherTile } from '../components/LauncherTile';
import type { DiscoveredApp, LauncherItem, ToastItem } from '../types/protocol';

interface LauncherPageProps {
  items: LauncherItem[];
  onLaunch: (id: string) => void;
  onReorder: (ids: string[]) => void;
  onToast: (kind: ToastItem['kind'], message: string) => void;
}

const EMPTY_FORM: Omit<LauncherItem, 'id' | 'order'> = {
  title: '',
  target: '',
  arguments: '',
  type: 'app',
  imageUrl: null,
  accentColor: '#2563eb',
  showOnHome: true
};

export const LauncherPage: React.FC<LauncherPageProps> = ({ items, onLaunch, onReorder, onToast }) => {
  const [editMode, setEditMode] = useState(false);
  const [orderDraft, setOrderDraft] = useState<LauncherItem[] | null>(null);
  const [dragState, setDragState] = useState<{
    id: string;
    pointerId: number;
    startX: number;
    startY: number;
    curX: number;
    curY: number;
    active: boolean;
    tileSize: number;
  } | null>(null);
  const justDraggedRef = useRef(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<Omit<LauncherItem, 'id' | 'order'>>(EMPTY_FORM);

  const [discoverOpen, setDiscoverOpen] = useState(false);
  const [discovered, setDiscovered] = useState<DiscoveredApp[]>([]);
  const [discoverQuery, setDiscoverQuery] = useState('');
  const [discoverLimit, setDiscoverLimit] = useState(36);
  const [failedDiscoverIcons, setFailedDiscoverIcons] = useState<Record<string, boolean>>({});
  const [loadingDiscover, setLoadingDiscover] = useState(false);

  const openAdd = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setModalOpen(true);
  };

  const openEdit = (item: LauncherItem) => {
    setEditingId(item.id);
    setForm({
      title: item.title,
      target: item.target,
      arguments: item.arguments,
      type: item.type,
      imageUrl: item.imageUrl,
      accentColor: item.accentColor,
      showOnHome: item.showOnHome
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim() || !form.target.trim()) {
      onToast('warning', 'タイトルと起動先を入力してください');
      return;
    }

    const url = editingId ? `/api/launcher/${encodeURIComponent(editingId)}` : '/api/launcher';
    const method = editingId ? 'PUT' : 'POST';
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...form, id: editingId ?? '' })
    });
    if (res.ok) {
      onToast('success', editingId ? 'タイルを更新しました' : 'タイルを追加しました');
      setModalOpen(false);
    } else {
      onToast('error', '保存に失敗しました');
    }
  };

  const handleDelete = async (id: string) => {
    const res = await fetch(`/api/launcher/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (res.ok) onToast('info', 'タイルを削除しました');
  };

  const moveItemByDelta = (index: number, delta: number) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= items.length) return;
    const ids = items.map((x) => x.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(nextIdx, 0, moved);
    onReorder(ids);
  };

  const displayedItems = orderDraft ?? items;
  const draggingItem = dragState?.active ? displayedItems.find((x) => x.id === dragState.id) ?? null : null;

  const handleTilePointerDown = (e: React.PointerEvent<HTMLDivElement>, item: LauncherItem) => {
    if (!editMode) return;
    // Ignore taps on edit/delete/arrow action buttons
    if ((e.target as HTMLElement).closest('button[data-action-btn]')) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    const rect = e.currentTarget.getBoundingClientRect();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setDragState({
      id: item.id,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      curX: e.clientX,
      curY: e.clientY,
      active: false,
      tileSize: Math.min(110, Math.max(76, rect.width))
    });
  };

  const handleTilePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;

    const dist = Math.hypot(e.clientX - dragState.startX, e.clientY - dragState.startY);
    const nowActive = dragState.active || dist >= 6;
    if (!nowActive) return;

    e.preventDefault();
    if (!dragState.active) {
      setOrderDraft(items);
    }
    setDragState((prev) =>
      prev ? { ...prev, active: true, curX: e.clientX, curY: e.clientY } : null
    );

    const hitEl = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-launcher-id]') as HTMLElement | null;
    const targetId = hitEl?.dataset.launcherId;
    if (targetId && targetId !== dragState.id) {
      setOrderDraft((prev) => {
        const list = prev ?? items;
        const fromIdx = list.findIndex((x) => x.id === dragState.id);
        const toIdx = list.findIndex((x) => x.id === targetId);
        if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return list;
        const next = [...list];
        const [moved] = next.splice(fromIdx, 1);
        next.splice(toIdx, 0, moved);
        return next;
      });
    }
  };

  const finishTileDrag = (e: React.PointerEvent<HTMLDivElement>, commit: boolean) => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    if (dragState.active) {
      justDraggedRef.current = true;
      window.setTimeout(() => {
        justDraggedRef.current = false;
      }, 120);

      if (commit && orderDraft) {
        onReorder(orderDraft.map((x) => x.id));
      }
    }
    setDragState(null);
    setOrderDraft(null);
  };

  const handleUploadImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch('/api/uploads', { method: 'POST', body: fd });
    if (res.ok) {
      const data = (await res.json()) as { url: string };
      setForm((prev) => ({ ...prev, imageUrl: data.url }));
      onToast('success', '画像をアップロードしました');
    } else {
      onToast('error', '画像アップロードに失敗しました');
    }
  };

  const openDiscover = async () => {
    setDiscoverOpen(true);
    setLoadingDiscover(true);
    try {
      const res = await fetch('/api/launcher/discover');
      if (res.ok) {
        setDiscovered((await res.json()) as DiscoveredApp[]);
      }
    } finally {
      setLoadingDiscover(false);
    }
  };

  const pickDiscovered = (app: DiscoveredApp) => {
    setForm({
      title: app.title,
      target: app.target,
      arguments: '',
      type: app.type,
      imageUrl: app.iconPreviewUrl,
      accentColor: app.type === 'steam' ? '#1d4ed8' : '#3b82f6',
      showOnHome: true
    });
    setDiscoverOpen(false);
    setEditingId(null);
    setModalOpen(true);
  };

  const filteredDiscover = discovered.filter((d) =>
    d.title.toLowerCase().includes(discoverQuery.toLowerCase())
  );

  return (
    <div className="launcher-page-shell">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
          {editMode
            ? 'アイコンをドラッグして並び替えできます（タップで編集／ホームへ即時反映）。'
            : 'タイルをタップすると Windows PC 上でアプリや URL を起動します。'}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-secondary" onClick={() => void openDiscover()}>
            <Search size={15} />
            <span>PC内アプリ / Steamから追加</span>
          </button>
          <button className="btn btn-primary" onClick={openAdd}>
            <Plus size={15} />
            <span>新規追加</span>
          </button>
          <button
            className={`btn ${editMode ? 'btn-danger' : 'btn-secondary'}`}
            onClick={() => setEditMode((v) => !v)}
          >
            <Edit3 size={15} />
            <span>{editMode ? '完了' : '編集・並び替え'}</span>
          </button>
        </div>
      </div>

      <div className="card launcher-deck-stage">
        <div className="launcher-deck-grid">
          {Array.from({ length: Math.max(18, Math.ceil(displayedItems.length / 6) * 6) }).map((_, slotIdx) => {
            const item = displayedItems[slotIdx];
            if (!item) {
              return (
                <div key={`empty-${slotIdx}`} className="streamdeck-slot">
                  <button
                    type="button"
                    className="streamdeck-empty-slot"
                    onClick={openAdd}
                    title="このスロットにアプリ / URL を追加"
                    aria-label="空きスロットに追加"
                  >
                    <Plus size={20} strokeWidth={1.75} />
                  </button>
                </div>
              );
            }

            const isBeingDragged = Boolean(dragState?.active && dragState.id === item.id);
            const resolvedImgSrc =
              item.imageUrl && item.imageUrl.startsWith('/api/icons/file') && !item.imageUrl.includes('hq=2')
                ? `${item.imageUrl}${item.imageUrl.includes('?') ? '&' : '?'}hq=2`
                : item.imageUrl;

            return (
              <div
                key={item.id}
                data-launcher-id={item.id}
                className="streamdeck-slot"
                onPointerDown={(e) => handleTilePointerDown(e, item)}
                onPointerMove={handleTilePointerMove}
                onPointerUp={(e) => finishTileDrag(e, true)}
                onPointerCancel={(e) => finishTileDrag(e, false)}
                style={{
                  opacity: isBeingDragged ? 0.28 : 1,
                  transform: isBeingDragged ? 'scale(0.94)' : undefined,
                  transition: 'transform 0.14s ease, opacity 0.14s ease',
                  touchAction: editMode ? 'none' : undefined,
                  userSelect: editMode ? 'none' : undefined,
                  WebkitUserSelect: editMode ? 'none' : undefined,
                  cursor: editMode ? (isBeingDragged ? 'grabbing' : 'grab') : undefined
                }}
              >
                <button
                  type="button"
                  className="streamdeck-key"
                  onClick={() => {
                    if (justDraggedRef.current) return;
                    if (editMode) openEdit(item);
                    else onLaunch(item.id);
                  }}
                  title={item.title}
                >
                  <div className="streamdeck-icon-box">
                    {resolvedImgSrc ? (
                      <img src={resolvedImgSrc} alt={item.title} className="streamdeck-icon-img" />
                    ) : (
                      <LauncherTile item={item} size="md" asDiv onLaunch={() => {}} />
                    )}
                  </div>
                  <span className="streamdeck-key-label">{item.title}</span>
                </button>

                {editMode && (
                  <>
                    <span
                      style={{
                        position: 'absolute',
                        top: 4,
                        left: 4,
                        padding: '1px 5px',
                        borderRadius: 6,
                        background: '#0B0D11',
                        border: '1px solid rgba(59, 130, 246, 0.45)',
                        color: 'var(--text-primary)',
                        fontSize: 9.5,
                        fontWeight: 700,
                        fontFamily: 'var(--font-mono)',
                        pointerEvents: 'none'
                      }}
                    >
                      #{slotIdx + 1}
                    </span>
                    <div style={{ position: 'absolute', top: 4, right: 4, display: 'flex', gap: 3 }}>
                      <button
                        data-action-btn="true"
                        className="btn btn-secondary"
                        style={{ height: 22, width: 22, padding: 0, borderRadius: 6 }}
                        onClick={() => openEdit(item)}
                        title="編集"
                        aria-label={`${item.title} を編集`}
                      >
                        <Edit3 size={11} />
                      </button>
                      <button
                        data-action-btn="true"
                        className="btn btn-danger"
                        style={{ height: 22, width: 22, padding: 0, borderRadius: 6 }}
                        onClick={() => void handleDelete(item.id)}
                        title="削除"
                        aria-label={`${item.title} を削除`}
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                    <div style={{ position: 'absolute', bottom: -10, left: '50%', transform: 'translateX(-50%)', display: 'flex', gap: 3, zIndex: 3 }}>
                      <button
                        data-action-btn="true"
                        className="ghost-btn ghost-btn-icon"
                        style={{ height: 20, width: 24, padding: 0, background: 'var(--bg-menu)' }}
                        disabled={slotIdx === 0}
                        onClick={() => moveItemByDelta(slotIdx, -1)}
                        title="前へ移動"
                        aria-label={`${item.title} を前へ移動`}
                      >
                        <ArrowLeft size={10} />
                      </button>
                      <button
                        data-action-btn="true"
                        className="ghost-btn ghost-btn-icon"
                        style={{ height: 20, width: 24, padding: 0, background: 'var(--bg-menu)' }}
                        disabled={slotIdx === displayedItems.length - 1}
                        onClick={() => moveItemByDelta(slotIdx, 1)}
                        title="後ろへ移動"
                        aria-label={`${item.title} を後ろへ移動`}
                      >
                        <ArrowRight size={10} />
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Floating drag ghost rendered directly on document.body so viewport coordinates stay pixel-perfect under any UI scale */}
      {dragState?.active && draggingItem &&
        createPortal(
          <div
            style={{
              position: 'fixed',
              left: dragState.curX - dragState.tileSize / 2,
              top: dragState.curY - dragState.tileSize / 2,
              width: dragState.tileSize,
              height: dragState.tileSize,
              zIndex: 9999,
              pointerEvents: 'none',
              transform: 'scale(1.08)',
              filter: 'drop-shadow(0 14px 28px rgba(0, 0, 0, 0.55))',
              opacity: 0.94
            }}
          >
            <LauncherTile item={draggingItem} size="lg" onLaunch={() => {}} />
          </div>,
          document.body
        )}

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div className="overlay-backdrop" onClick={() => setModalOpen(false)}>
          <form className="modal-card" onClick={(e) => e.stopPropagation()} onSubmit={handleSave}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <span style={{ fontSize: 17, fontWeight: 800 }}>
                {editingId ? 'ランチャー項目を編集' : 'ランチャー項目を追加'}
              </span>
              <button type="button" className="icon-btn" onClick={() => setModalOpen(false)} aria-label="閉じる">
                <X size={18} />
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="field-group">
                <label className="field-label">表示名</label>
                <input
                  className="text-input"
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="例: Apex Legends / YouTube"
                  required
                />
              </div>

              <div className="field-group">
                <label className="field-label">種別</label>
                <select
                  className="text-input"
                  value={form.type}
                  onChange={(e) => setForm({ ...form, type: e.target.value as LauncherItem['type'] })}
                >
                  <option value="app">アプリ / ショートカット (.exe / .lnk)</option>
                  <option value="url">Web URL (https://...)</option>
                  <option value="steam">Steam ゲーム (steam://rungameid/...)</option>
                </select>
              </div>

              <div className="field-group">
                <label className="field-label">起動先（パスまたはURL）</label>
                <input
                  className="text-input"
                  value={form.target}
                  onChange={(e) => setForm({ ...form, target: e.target.value })}
                  placeholder="https://www.youtube.com または C:\Program Files\...\app.exe"
                  required
                />
              </div>

              <div className="field-group">
                <label className="field-label">画像URL または 画像アップロード</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    className="text-input"
                    style={{ flex: 1 }}
                    value={form.imageUrl ?? ''}
                    onChange={(e) => setForm({ ...form, imageUrl: e.target.value || null })}
                    placeholder="任意（画像URLや /uploads/...）"
                  />
                  <label className="btn btn-secondary" style={{ cursor: 'pointer', flexShrink: 0 }}>
                    <Upload size={15} />
                    <span>選択</span>
                    <input type="file" accept="image/*" hidden onChange={handleUploadImage} />
                  </label>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                  <input
                    type="checkbox"
                    checked={form.showOnHome}
                    onChange={(e) => setForm({ ...form, showOnHome: e.target.checked })}
                  />
                  ホーム画面にも表示する
                </label>

                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--text-secondary)' }}>
                  背景色
                  <input
                    type="color"
                    value={form.accentColor}
                    onChange={(e) => setForm({ ...form, accentColor: e.target.value })}
                    style={{ width: 32, height: 28, border: 'none', background: 'none' }}
                  />
                </label>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>
                  キャンセル
                </button>
                <button type="submit" className="btn btn-primary">
                  保存
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Discover Installed Apps / Steam Modal */}
      {discoverOpen && (
        <div className="overlay-backdrop" onClick={() => setDiscoverOpen(false)}>
          <div className="modal-card" style={{ width: 'min(640px, 94vw)' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <span style={{ fontSize: 17, fontWeight: 800 }}>PC内アプリ / Steamゲームから選択</span>
              <button className="icon-btn" onClick={() => setDiscoverOpen(false)} aria-label="閉じる">
                <X size={18} />
              </button>
            </div>

            <input
              id="discover-search"
              name="discover-search"
              aria-label="アプリ名・ゲーム名で検索"
              className="text-input"
              style={{ width: '100%', marginBottom: 12 }}
              placeholder="アプリ名・ゲーム名で検索..."
              value={discoverQuery}
              onChange={(e) => {
                setDiscoverQuery(e.target.value);
                setDiscoverLimit(36);
              }}
            />

            {loadingDiscover ? (
              <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-secondary)' }}>スキャン中...</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(175px, 1fr))', gap: 8, maxHeight: '52vh', overflowY: 'auto' }}>
                  {filteredDiscover.slice(0, discoverQuery.trim() ? 80 : discoverLimit).map((app) => {
                    const iconKey = `${app.type}_${app.target}`;
                    const hasValidIcon = Boolean(app.iconPreviewUrl) && !failedDiscoverIcons[iconKey];
                    const slotW = app.type === 'steam' ? 48 : 28;
                    return (
                      <button
                        key={iconKey}
                        onClick={() => pickDiscovered(app)}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 10,
                          padding: 10,
                          borderRadius: 12,
                          background: 'rgba(255,255,255,0.05)',
                          border: '1px solid rgba(255,255,255,0.08)',
                          textAlign: 'left'
                        }}
                      >
                        <div
                          style={{
                            width: slotW,
                            height: 28,
                            borderRadius: 6,
                            background: 'rgba(255,255,255,0.07)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            overflow: 'hidden',
                            flexShrink: 0
                          }}
                        >
                          {hasValidIcon ? (
                            <img
                              src={app.iconPreviewUrl!}
                              alt=""
                              loading="lazy"
                              onError={() =>
                                setFailedDiscoverIcons((prev) => (prev[iconKey] ? prev : { ...prev, [iconKey]: true }))
                              }
                              style={{
                                width: '100%',
                                height: '100%',
                                objectFit: 'cover'
                              }}
                            />
                          ) : app.type === 'steam' ? (
                            <Gamepad2 size={15} color="#94a3b8" />
                          ) : (
                            <AppWindow size={15} color="#94a3b8" />
                          )}
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 12, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {app.title}
                          </div>
                          <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                            {app.type === 'steam' ? 'Steamゲーム' : 'アプリ'}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                  {filteredDiscover.length === 0 && (
                    <div style={{ color: 'var(--text-muted)', fontSize: 13, padding: 12 }}>該当するアプリがありません</div>
                  )}
                </div>
                {!discoverQuery.trim() && filteredDiscover.length > discoverLimit && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ alignSelf: 'center', height: 32, fontSize: 12 }}
                    onClick={() => setDiscoverLimit((n) => n + 60)}
                  >
                    さらに表示（残り {filteredDiscover.length - discoverLimit} 件）
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
