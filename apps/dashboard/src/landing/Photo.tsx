import type { CSSProperties } from "react";

type PhotoProps = { name: string; className?: string; style?: CSSProperties };

export function Photo({ name, className = "", style }: PhotoProps) {
  return (
    <span className={`photo ${className}`} style={style}>
      <img
        src={`/landing/${name}.webp`}
        alt=""
        draggable={false}
        onError={(event) => (event.currentTarget.style.visibility = "hidden")}
      />
    </span>
  );
}
