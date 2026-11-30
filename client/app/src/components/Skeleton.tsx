import './Skeleton.css'

// A quiet placeholder for content that is still arriving. It never carries
// meaning of its own, so it is always hidden from assistive technology.
export function Skeleton({ width = '100%', height = 12, circle = false, className = '' }: { width?: number | string; height?: number | string; circle?: boolean; className?: string }) {
  return <span className={`skeleton ${circle ? 'skeleton-circle' : ''} ${className}`} style={{ width, height }} aria-hidden="true" />
}
