import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  MonitorUp,
  MonitorOff,
  Volume2,
  VolumeX,
  PhoneOff,
  X,
  Headphones,
  ScreenShare,
  ScreenShareOff,
} from 'lucide-react';
import { Avatar } from './ui.jsx';
import { initials } from '../lib/format.js';

function uidOf(p) {
  return Number(p?.userId ?? p?.id ?? 0);
}

const RTC_CONFIG = {
  iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }],
};

export default function VoicePanel({ socket, user, voice, participants, onLeave, onToast }) {
  const selfId = user.id;
  const [micOn, setMicOn] = useState(false);
  const [camOn, setCamOn] = useState(false);
  const [screenOn, setScreenOn] = useState(false);
  const [deafened, setDeafened] = useState(false);
  const [mediaReady, setMediaReady] = useState(false);
  const [micError, setMicError] = useState('');
  const [remoteStreams, setRemoteStreams] = useState({});
  const [volumes, setVolumes] = useState({});
  const [previewTrack, setPreviewTrack] = useState(null);

  const peersRef = useRef(new Map()); // uid -> { pc, videoSender, remoteStream, polite }
  const audioTrackRef = useRef(null);
  const camTrackRef = useRef(null);
  const screenTrackRef = useRef(null);
  const videoTrackRef = useRef(null); // aktif gönderilen video (ekran veya kamera)
  const mediaReadyRef = useRef(false);
  const queuedSignalsRef = useRef([]);
  const participantsRef = useRef(participants);
  participantsRef.current = participants;

  const others = useMemo(
    () => (participants || []).filter((p) => uidOf(p) !== selfId),
    [participants, selfId]
  );
  const othersRef = useRef(others);
  othersRef.current = others;

  /* ---------- WebRTC yardımcıları ---------- */

  const pushVideoTrack = useCallback(async (track) => {
    videoTrackRef.current = track || null;
    for (const peer of peersRef.current.values()) {
      try {
        if (peer.videoSender) await peer.videoSender.replaceTrack(track || null);
      } catch {
        /* tek bir eş için replaceTrack hatası diğerlerini etkilemesin */
      }
    }
  }, []);

  const closePeer = useCallback((uid) => {
    const peer = peersRef.current.get(uid);
    if (!peer) return;
    peersRef.current.delete(uid);
    try {
      peer.pc.onicecandidate = null;
      peer.pc.ontrack = null;
      peer.pc.onnegotiationneeded = null;
      peer.pc.close();
    } catch {
      /* yoksay */
    }
    setRemoteStreams((prev) => {
      if (!(uid in prev)) return prev;
      const next = { ...prev };
      delete next[uid];
      return next;
    });
  }, []);

  const ensurePeer = useCallback(
    (uid, polite) => {
      if (peersRef.current.has(uid)) return peersRef.current.get(uid);
      const pc = new RTCPeerConnection(RTC_CONFIG);
      const remoteStream = new MediaStream();
      const peer = { pc, videoSender: null, remoteStream, polite };
      peersRef.current.set(uid, peer);

      const audioTrack = audioTrackRef.current;
      const audioTx = audioTrack
        ? pc.addTrack(audioTrack, remoteStream)
        : pc.addTransceiver('audio', { direction: 'recvonly' });
      if (audioTx && audioTx.sender) {
        peer.videoSender = pc.addTransceiver('video', { direction: 'recvonly' }).sender;
      }
      const videoTrack = videoTrackRef.current;
      if (videoTrack && peer.videoSender) {
        peer.videoSender.replaceTrack(videoTrack).catch(() => {});
      }

      pc.ontrack = (ev) => {
        const stream = ev.streams && ev.streams[0] ? ev.streams[0] : peer.remoteStream;
        if (stream !== peer.remoteStream) {
          stream.getTracks().forEach((t) => {
            if (!peer.remoteStream.getTracks().includes(t)) peer.remoteStream.addTrack(t);
          });
        }
        setRemoteStreams((prev) => ({ ...prev, [uid]: peer.remoteStream }));
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate) socket.emit('rtc:signal', { to: uid, data: { candidate: ev.candidate } });
      };

      pc.onnegotiationneeded = async () => {
        if (!pc.localDescription && !peer.polite && peer.videoSender && peer.videoSender.track) return;
        try {
          if (peer.polite) return; // nazik taraf teklifi karşı tarafın offer'ı ile yanıtlar
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          socket.emit('rtc:signal', { to: uid, data: { sdp: pc.localDescription } });
        } catch {
          /* teklif oluşturulamadı */
        }
      };

      return peer;
    },
    [socket]
  );

  const handleSignal = useCallback(
    async (msg) => {
      const from = Number(msg?.from);
      const data = msg?.data;
      if (!from || from === selfId || !data) return;
      const known = peersRef.current.has(from);
      if (!known && !othersRef.current.some((p) => uidOf(p) === from)) return;
      const peer = ensurePeer(from, selfId < from);
      const pc = peer.pc;
      try {
        if (data.sdp) {
          await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
          if (data.sdp.type === 'offer') {
            for (const tr of pc.getTransceivers()) {
              const t = tr.receiver && tr.receiver.track;
              if (t && t.kind === 'video') tr.direction = 'recvonly';
              else if (t && t.kind === 'audio') tr.direction = 'recvonly';
            }
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            socket.emit('rtc:signal', { to: from, data: { sdp: pc.localDescription } });
          }
        } else if (data.candidate) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
          } catch {
            /* aday sırası sorunları yoksayılır */
          }
        }
      } catch {
        /* sinyal işlenemedi */
      }
    },
    [ensurePeer, selfId, socket]
  );

  /* ---------- Mikrofon / kamera hazırlığı ---------- */

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setMicError('Tarayıcınız mikrofon erişimini desteklemiyor.');
          return;
        }
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const track = stream.getAudioTracks()[0];
        audioTrackRef.current = track;
        track.enabled = true;
        setMicOn(true);
        socket.emit('voice:update', { muted: false });
      } catch (err) {
        const name = err && err.name;
        if (name === 'NotAllowedError' || name === 'SecurityError') {
          setMicError('Mikrofon izni verilmedi. Tarayıcı ayarlarından izin verip yeniden katılabilirsiniz.');
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setMicError('Kullanılan mikrofon bulunamadı. Dinlemeye devam edebilirsiniz.');
        } else {
          setMicError('Mikrofona erişilemedi. Yalnızca dinleme modundasınız.');
        }
      } finally {
        if (!cancelled) {
          mediaReadyRef.current = true;
          setMediaReady(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [socket]);

  /* ---------- Sinyal dinleyicisi ve temizlik ---------- */

  useEffect(() => {
    const onSignal = (msg) => {
      if (!mediaReadyRef.current) {
        queuedSignalsRef.current.push(msg);
        return;
      }
      handleSignal(msg);
    };
    socket.on('rtc:signal', onSignal);
    return () => {
      socket.off('rtc:signal', onSignal);
      for (const uid of [...peersRef.current.keys()]) closePeer(uid);
      const tracks = [audioTrackRef.current, camTrackRef.current, screenTrackRef.current];
      for (const t of tracks) {
        try {
          if (t) t.stop();
        } catch {
          /* yoksay */
        }
      }
      audioTrackRef.current = null;
      camTrackRef.current = null;
      screenTrackRef.current = null;
      videoTrackRef.current = null;
      try {
        socket.emit('voice:update', { muted: true, video: false, screen: false });
      } catch {
        /* yoksay */
      }
    };
  }, [closePeer, handleSignal, socket]);

  /* ---------- Katılımcı değişikliklerinde eş oluşturma ---------- */

  useEffect(() => {
    if (!mediaReady) return;
    const queued = queuedSignalsRef.current.splice(0);
    for (const msg of queued) handleSignal(msg);

    const current = others.map(uidOf).filter(Boolean);
    for (const uid of current) {
      if (!peersRef.current.has(uid)) {
        const peer = ensurePeer(uid, selfId < uid);
        // ilk katılan taraf teklifi başlatır
        if (selfId < uid && peer.pc.signalingState === 'stable') {
          setTimeout(async () => {
            if (!peersRef.current.has(uid)) return;
            try {
              const offer = await peer.pc.createOffer();
              await peer.pc.setLocalDescription(offer);
              socket.emit('rtc:signal', { to: uid, data: { sdp: peer.pc.localDescription } });
            } catch {
              /* yoksay */
            }
          }, 120);
        }
      }
    }
    for (const uid of [...peersRef.current.keys()]) {
      if (!current.includes(uid)) closePeer(uid);
    }
  }, [others, mediaReady, mediaReady, ensurePeer, selfId, socket, handleSignal, closePeer]);

  /* ---------- Kontroller ---------- */

  const toggleMic = () => {
    const track = audioTrackRef.current;
    if (!track) {
      onToast?.(micError || 'Mikrofon bulunamadı.', 'error');
      return;
    }
    const next = !micOn;
    track.enabled = next;
    setMicOn(next);
    socket.emit('voice:update', { muted: !next });
  };

  const toggleCamera = async () => {
    if (camTrackRef.current) {
      camTrackRef.current.stop();
      camTrackRef.current = null;
      setCamOn(false);
      const active = screenTrackRef.current || null;
      await pushVideoTrack(active);
      setPreviewTrack(active);
      socket.emit('voice:update', { video: false });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 } });
      const track = stream.getVideoTracks()[0];
      camTrackRef.current = track;
      setCamOn(true);
      if (!screenTrackRef.current) {
        await pushVideoTrack(track);
        setPreviewTrack(track);
        socket.emit('voice:update', { video: true });
      }
    } catch (err) {
      const name = err && err.name;
      onToast?.(
        name === 'NotAllowedError' ? 'Kamera izni verilmedi.' : 'Kameraya erişilemedi veya kamera bulunamadı.',
        'error'
      );
    }
  };

  const stopScreenShare = async () => {
    const track = screenTrackRef.current;
    if (!track) return;
    screenTrackRef.current = null;
    try {
      track.onended = null;
      track.stop();
    } catch {
      /* yoksay */
    }
    setScreenOn(false);
    const active = camTrackRef.current || null;
    await pushVideoTrack(active);
    setPreviewTrack(active);
    socket.emit('voice:update', { screen: false });
  };

  const toggleScreen = async () => {
    if (screenTrackRef.current) {
      await stopScreenShare();
      return;
    }
    try {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        onToast?.('Bu tarayıcı ekran paylaşımını desteklemiyor.', 'error');
        return;
      }
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const track = stream.getVideoTracks()[0];
      screenTrackRef.current = track;
      track.onended = () => {
        stopScreenShare();
      };
      await pushVideoTrack(track);
      setPreviewTrack(track);
      setScreenOn(true);
      socket.emit('voice:update', { screen: true });
    } catch (err) {
      if (err && err.name !== 'NotAllowedError') {
        onToast?.('Ekran paylaşımı başlatılamadı.', 'error');
      }
    }
  };

  const toggleDeafen = () => {
    const next = !deafened;
    setDeafened(next);
    socket.emit('voice:update', { deafened: next });
  };

  const setVolume = (uid, value) => {
    setVolumes((prev) => ({ ...prev, [uid]: value }));
  };

  const leave = () => {
    onLeave?.();
  };

  /* ---------- Görüntü ---------- */

  const selfVideoOn = camOn || screenOn;

  return (
    <div className="voice-panel" role="region" aria-label="Sesli kanal görüşmesi">
      <div className="voice-head">
        <div className="voice-head-info">
          <b>{voice?.channelName || 'Sesli kanal'}</b>
          <span>
            {voice?.serverName ? `${voice.serverName} • ` : ''}
            {(participants || []).length} kişi
          </span>
        </div>
        <button type="button" className="icon-btn" onClick={leave} aria-label="Görüşmeyi kapat">
          <X size={18} />
        </button>
      </div>

      <div className="voice-grid">
        {(participants || []).map((p) => {
          const uid = uidOf(p);
          const isSelf = uid === selfId;
          const showVideo = isSelf ? selfVideoOn : Boolean(p.video || p.screen);
          return (
            <div className="voice-tile" key={uid}>
              {showVideo ? (
                <VideoSurface
                  stream={isSelf ? null : remoteStreams[uid] || null}
                  track={isSelf ? previewTrack : null}
                  muted
                  mirror={isSelf && camOn && !screenOn}
                />
              ) : (
                <div className="voice-tile-avatar">
                  <Avatar
                    user={isSelf ? user : { username: p.username, avatar: p.avatar, color: p.color }}
                    size={64}
                    showStatus={false}
                  />
                </div>
              )}
              <div className="voice-tile-name">
                <span>{isSelf ? `${p.username || user.username} (siz)` : p.username}</span>
                {p.muted ? <MicOff size={13} /> : null}
                {p.deafened ? <VolumeX size={13} /> : null}
                {p.screen ? <ScreenShare size={13} /> : null}
              </div>
            </div>
          );
        })}
      </div>

      {micError ? <p className="hint voice-hint">{micError}</p> : null}

      {others.length > 0 ? (
        <div className="voice-members">
          {others.map((p) => {
            const uid = uidOf(p);
            const vol = volumes[uid] ?? 1;
            return (
              <div className="voice-member" key={uid}>
                <Avatar user={{ username: p.username, avatar: p.avatar, color: p.color }} size={28} showStatus={false} />
                <span className="voice-member-name">{p.username}</span>
                <Volume2 size={15} aria-hidden="true" />
                <input
                  className="voice-volume"
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={vol}
                  onChange={(e) => setVolume(uid, Number(e.target.value))}
                  aria-label={`${p.username} ses seviyesi`}
                />
                <audio
                  autoPlay
                  playsInline
                  ref={(el) => {
                    if (!el) return;
                    const stream = remoteStreams[uid];
                    if (stream && el.srcObject !== stream) el.srcObject = stream;
                    el.volume = vol;
                    el.muted = deafened;
                  }}
                />
              </div>
            );
          })}
        </div>
      ) : null}

      <div className="voice-controls">
        <button
          type="button"
          className={`vbtn${micOn ? '' : ' off'}`}
          onClick={toggleMic}
          title={micOn ? 'Mikrofonu kapat' : 'Mikrofonu aç'}
          aria-label={micOn ? 'Mikrofonu kapat' : 'Mikrofonu aç'}
          aria-pressed={micOn}
        >
          {micOn ? <Mic size={18} /> : <MicOff size={18} />}
        </button>
        <button
          type="button"
          className={`vbtn${camOn ? '' : ' off'}`}
          onClick={toggleCamera}
          title={camOn ? 'Kamerayı kapat' : 'Kamerayı aç'}
          aria-label={camOn ? 'Kamerayı kapat' : 'Kamerayı aç'}
          aria-pressed={camOn}
        >
          {camOn ? <Video size={18} /> : <VideoOff size={18} />}
        </button>
        <button
          type="button"
          className={`vbtn${screenOn ? '' : ' off'}`}
          onClick={toggleScreen}
          title={screenOn ? 'Ekran paylaşımını durdur' : 'Ekranı paylaş'}
          aria-label={screenOn ? 'Ekran paylaşımını durdur' : 'Ekranı paylaş'}
          aria-pressed={screenOn}
        >
          {screenOn ? <ScreenShareOff size={18} /> : <MonitorUp size={18} />}
        </button>
        <button
          type="button"
          className={`vbtn${deafened ? ' off' : ''}`}
          onClick={toggleDeafen}
          title={deafened ? 'Sesi aç' : 'Kulaklığı kapat'}
          aria-label={deafened ? 'Sesi aç' : 'Kulaklığı kapat'}
          aria-pressed={deafened}
        >
          {deafened ? <VolumeX size={18} /> : <Headphones size={18} />}
        </button>
        <button type="button" className="vbtn leave" onClick={leave} title="Görüşmeden ayrıl" aria-label="Görüşmeden ayrıl">
          <PhoneOff size={18} />
        </button>
      </div>
    </div>
  );
}

function VideoSurface({ stream, track, muted, mirror }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const source = stream || (track ? new MediaStream([track]) : null);
    el.srcObject = source;
    return () => {
      if (el) el.srcObject = null;
    };
  }, [stream, track]);

  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted={muted}
      style={{ transform: mirror ? 'scaleX(-1)' : 'none' }}
      className="voice-video"
    />
  );
}
