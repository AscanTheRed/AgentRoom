import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import heroImage from "@/assets/hero-blue-star.jpg.asset.json";
import { Button } from "@/components/ui/button";

const FORMATS = [
  { src: "/videos/hero-blue-star.webm", type: 'video/webm; codecs="vp9"' },
  { src: "/videos/hero-blue-star.mp4", type: 'video/mp4; codecs="avc1.64001f"' },
];

type Connection = EventTarget & { saveData?: boolean; effectiveType?: string };

export function LandingBackground() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const userPaused = useRef(false);
  const [sources, setSources] = useState<typeof FORMATS>([]);
  const [ready, setReady] = useState(false);
  const [paused, setPaused] = useState(false);
  const playRef = useRef<() => void>(() => {});

  // SSR and the first client render have no sources: only the original image loads.
  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const connection = (navigator as Navigator & { connection?: Connection }).connection;
    const update = () => {
      const saveData = connection?.saveData || ["slow-2g", "2g"].includes(connection?.effectiveType ?? "");
      videoRef.current?.pause();
      setReady(false);
      setSources(motion.matches || saveData ? [] : FORMATS.filter(({ type }) => videoRef.current?.canPlayType(type)));
    };
    update();
    motion.addEventListener("change", update);
    connection?.addEventListener("change", update);
    return () => {
      motion.removeEventListener("change", update);
      connection?.removeEventListener("change", update);
    };
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let disposed = false;
    const playing = () => {
      if (!disposed && !document.hidden && !userPaused.current) setReady(true);
    };
    const failed = () => {
      if (disposed) return;
      video.pause();
      setReady(false);
      setSources([]);
    };
    const play = () => {
      if (disposed || document.hidden || userPaused.current || sources.length === 0) return;
      video.muted = true;
      void video.play().then(playing).catch(failed);
    };
    const visibility = () => {
      if (document.hidden) video.pause();
      else play();
    };
    playRef.current = play;
    video.addEventListener("playing", playing);
    video.addEventListener("error", failed);
    document.addEventListener("visibilitychange", visibility);
    video.muted = true;
    video.load();
    play();
    return () => {
      disposed = true;
      video.removeEventListener("playing", playing);
      video.removeEventListener("error", failed);
      document.removeEventListener("visibilitychange", visibility);
      video.pause();
    };
  }, [sources]);

  const toggle = () => {
    userPaused.current = !userPaused.current;
    setPaused(userPaused.current);
    if (userPaused.current) videoRef.current?.pause();
    else playRef.current();
  };

  return (
    <>
      <img
        src={heroImage.url}
        alt=""
        fetchPriority="high"
        width={1280}
        height={720}
        className="pointer-events-none fixed inset-0 -z-20 size-full object-cover object-top"
      />
      <video
        ref={videoRef}
        data-testid="landing-background-video"
        autoPlay
        muted
        loop
        playsInline
        preload="none"
        poster={heroImage.url}
        aria-hidden="true"
        tabIndex={-1}
        disablePictureInPicture
        className="pointer-events-none fixed inset-0 -z-20 size-full object-cover object-top transition-opacity duration-[1200ms] ease-in-out motion-reduce:transition-none"
        style={{ opacity: ready ? 1 : 0 }}
      >
        {sources.map(({ src, type }) => <source key={src} src={src} type={type} />)}
      </video>
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 -z-10 bg-linear-to-r from-background/30 via-transparent to-transparent"
      />
      {ready && sources.length > 0 && (
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          aria-label={paused ? "Play background animation" : "Pause background animation"}
          aria-pressed={paused}
          onClick={toggle}
          className="fixed right-2 bottom-[max(0.5rem,env(safe-area-inset-bottom))] z-50 border-border/50 bg-background/50 text-foreground/80 backdrop-blur-sm focus-visible:ring-2 focus-visible:ring-primary sm:right-4"
        >
          {paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
        </Button>
      )}
    </>
  );
}