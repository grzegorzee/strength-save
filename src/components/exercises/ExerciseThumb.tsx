import { useState } from 'react';
import { Dumbbell } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getExercisePosterUrl } from '@/lib/exercise-media';

interface ExerciseThumbProps {
  /** Kanoniczna (PL) nazwa ćwiczenia: po niej szukamy postera na CDN. */
  name: string;
  className?: string;
}

/**
 * Miniatura ćwiczenia na listach (okno wyboru, biblioteka). Poster JPEG z CDN,
 * NIE <video> (Z195: WebKit nie maluje klatki przy preload=metadata, a lista
 * nie może trzymać dekoderów). Media są dodatkiem: brak animacji albo błąd
 * sieci daje ikonę, wiersz działa dalej. Dekoracja, więc ukryta przed czytnikiem.
 */
export const ExerciseThumb = ({ name, className }: ExerciseThumbProps) => {
  const posterUrl = getExercisePosterUrl(name);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showPoster = posterUrl !== null && failedUrl !== posterUrl;

  return (
    <span
      aria-hidden="true"
      data-testid="exercise-thumb"
      className={cn(
        'relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-surface-highest text-primary',
        className,
      )}
    >
      {showPoster ? (
        <>
          <img
            src={posterUrl}
            alt=""
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover"
            onError={() => setFailedUrl(posterUrl)}
          />
          {/* Postery są jasne; lekkie przyciemnienie jak na karcie ćwiczenia. */}
          <span className="absolute inset-0 bg-black/15" />
        </>
      ) : (
        <Dumbbell className="h-4 w-4" />
      )}
    </span>
  );
};
