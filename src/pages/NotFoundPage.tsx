import { Compass, Home } from 'lucide-react';
import { Link } from 'react-router-dom';

export default function NotFoundPage() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center text-center">
      <span className="grid h-16 w-16 place-items-center rounded-2xl border border-line bg-surface text-accent">
        <Compass size={28} aria-hidden="true" />
      </span>
      <h1 className="mt-5 text-2xl font-semibold tracking-tight text-ink">Page not found</h1>
      <p className="mt-2 max-w-sm text-sm text-dim">That link does not exist. Your music is still safe — head back to your library.</p>
      <Link to="/" className="btn btn-primary mt-5 h-10 px-5 text-sm">
        <Home size={16} /> Go home
      </Link>
    </div>
  );
}
