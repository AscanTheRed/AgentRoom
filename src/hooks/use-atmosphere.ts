import { useCallback, useEffect, useState } from "react";
import {
  getDefaultAtmospherePreference,
  loadHomeAtmosphere,
  loadRoomAtmosphere,
  saveHomeAtmosphere,
  saveRoomAtmosphere,
  type AtmospherePreference,
} from "@/lib/room-atmospheres";

/**
 * One person's atmosphere for a room (pass its id) or for Home (pass null). The saved choice is
 * read from this browser after hydration, so the server and the first render always show Classic.
 */
export function useAtmosphere(userId: string, roomId: string | null) {
  const surface = roomId === null ? "home" : "room";
  const [saved, setSaved] = useState<AtmospherePreference>(() => getDefaultAtmospherePreference({ surface, mobile: false }));
  const [preview, setPreview] = useState<AtmospherePreference | null>(null);

  useEffect(() => {
    setPreview(null);
    setSaved(roomId === null ? loadHomeAtmosphere(userId) : loadRoomAtmosphere(userId, roomId));
  }, [userId, roomId]);

  const save = useCallback(
    (preference: AtmospherePreference) => {
      setSaved(preference);
      if (roomId === null) saveHomeAtmosphere(userId, preference);
      else saveRoomAtmosphere(userId, roomId, preference);
    },
    [userId, roomId],
  );

  return { saved, active: preview ?? saved, setPreview, save };
}
