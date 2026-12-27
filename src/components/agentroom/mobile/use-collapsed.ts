// A collapsible section on phones that remembers its state in this browser.
import { useEffect, useState } from "react";

export function useCollapsed(storageKey: string): [boolean, () => void] {
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(storageKey) === "true");
    } catch {
      // Storage may be unavailable.
    }
  }, [storageKey]);
  function toggle() {
    const next = !collapsed;
    setCollapsed(next);
    try {
      window.localStorage.setItem(storageKey, String(next));
    } catch {
      // The toggle still works without storage.
    }
  }
  return [collapsed, toggle];
}
