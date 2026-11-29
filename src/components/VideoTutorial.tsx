import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Tutorial } from '../utils/tutoriais';

interface VideoTutorialProps {
  videos: Tutorial[];
  /** Indice do video que abre primeiro. */
  inicial?: number;
  onClose: () => void;
}

/**
 * Player dos videos de tutorial, por cima de tudo (inclusive do guia e da Ajuda).
 * Com mais de um video, mostra as abas para trocar e passa sozinho para o
 * proximo quando um termina. Sem som: os videos sao so imagem e legenda.
 */
export const VideoTutorial: React.FC<VideoTutorialProps> = ({ videos, inicial = 0, onClose }) => {
  const [atual, setAtual] = useState(inicial);
  const video = videos[atual];

  useEffect(() => {
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [onClose]);

  if (!video) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={video.titulo}
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, zIndex: 100050, background: 'rgba(26,12,36,.84)',
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        padding: 'calc(env(safe-area-inset-top, 0px) + 16px) 16px calc(env(safe-area-inset-bottom, 0px) + 16px)',
        fontFamily: "'Manrope', sans-serif",
      }}
    >
      <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(100%, calc(min(78vh, 720px) * 9 / 16))' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 10, color: '#fff' }}>
          <div style={{ minWidth: 0 }}>
            {videos.length > 1 && (
              <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: '.08em', color: '#F5B9C6', textTransform: 'uppercase' }}>
                Vídeo {atual + 1} de {videos.length}
              </div>
            )}
            <div style={{ fontSize: 15, fontWeight: 800, lineHeight: 1.25 }}>{video.titulo}</div>
          </div>
          <button
            type="button"
            aria-label="Fechar vídeo"
            onClick={onClose}
            style={{ flex: 'none', width: 40, height: 40, borderRadius: '50%', border: 'none', background: '#fff', color: '#3A2350', fontSize: 22, fontWeight: 800, cursor: 'pointer', lineHeight: 1 }}
          >
            ×
          </button>
        </div>

        <div style={{ position: 'relative', width: '100%', aspectRatio: '9 / 16', borderRadius: 22, overflow: 'hidden', background: '#F7F1F5', boxShadow: '0 20px 50px rgba(0,0,0,.45)' }}>
          <video
            key={video.src}
            src={video.src}
            autoPlay
            muted
            playsInline
            controls
            preload="auto"
            onEnded={() => { if (atual < videos.length - 1) setAtual(atual + 1); }}
            style={{ display: 'block', width: '100%', height: '100%', objectFit: 'cover' }}
          />
        </div>

        {videos.length > 1 && (
          // Uma linha so, rolando para o lado: quebrando em varias linhas, no
          // celular estreito empurrava o titulo e o x para fora da tela.
          <div style={{ display: 'flex', gap: 6, marginTop: 12, overflowX: 'auto', scrollbarWidth: 'none', paddingBottom: 2 }}>
            {videos.map((v, i) => (
              <button
                key={v.id}
                type="button"
                ref={i === atual ? (el) => el?.scrollIntoView({ block: 'nearest', inline: 'center' }) : undefined}
                onClick={() => setAtual(i)}
                aria-pressed={i === atual}
                style={{
                  flex: 'none', whiteSpace: 'nowrap',
                  border: 'none', borderRadius: 999, padding: '7px 12px', cursor: 'pointer', fontFamily: 'inherit',
                  fontSize: 12, fontWeight: 800,
                  background: i === atual ? '#F5B9C6' : 'rgba(255,255,255,.14)',
                  color: i === atual ? '#3A2350' : '#fff',
                }}
              >
                {v.titulo}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};
