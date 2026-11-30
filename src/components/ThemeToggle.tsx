import { Sun, Moon } from "lucide-react";
import { useTheme } from "@/lib/theme-manager";
import { cn } from "@/lib/utils";

interface ThemeToggleProps {
  className?: string;
  showLabel?: boolean;
}

export function ThemeToggle({ className, showLabel = false }: ThemeToggleProps) {
  const { theme, setTheme, isDark } = useTheme();

  return (
    <button
      type="button"
      onClick={() => setTheme(isDark ? "light" : "dark")}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-xl border border-border-subtle bg-surface-2/80 px-2.5 py-1.5 text-xs font-medium text-text hover:border-brand/40 hover:bg-surface-3 hover:text-brand transition-all backdrop-blur-sm cursor-pointer shadow-sm select-none",
        className,
      )}
      aria-label={`Switch to ${isDark ? "light" : "dark"} theme`}
      title={`Switch to ${isDark ? "light" : "dark"} mode`}
    >
      {isDark ? (
        <Sun className="h-3.5 w-3.5 text-amber-400 transition-transform duration-300 hover:rotate-45" />
      ) : (
        <Moon className="h-3.5 w-3.5 text-indigo-500 transition-transform duration-300 hover:-rotate-12" />
      )}
      {showLabel && (
        <span className="text-[11px] font-semibold text-text-secondary">
          {isDark ? "Light" : "Dark"}
        </span>
      )}
    </button>
  );
}
