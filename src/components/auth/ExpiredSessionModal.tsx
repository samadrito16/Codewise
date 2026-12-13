import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Clock, LogIn, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

export default function ExpiredSessionModal() {
  const { sessionExpired, dismissSessionExpired, status, user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [isOpen, setIsOpen] = useState(false);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    // Only open if sessionExpired is true and the user is NOT actively authenticated
    if (sessionExpired && status !== 'authenticated' && !user) {
      setIsOpen(true);
    } else if (status === 'authenticated' || Boolean(user)) {
      setIsOpen(false);
    }
  }, [sessionExpired, status, user]);

  function handleReLogin() {
    setIsOpen(false);
    dismissSessionExpired();
    navigate('/login', {
      state: { from: location },
      replace: true,
    });
  }

  function handleDismiss() {
    setIsOpen(false);
    dismissSessionExpired();
  }

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="expired-session-modal"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16, ease: [0.32, 0.72, 0, 1] }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="session-expired-title"
        >
          <motion.div
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 6 }}
            animate={reduceMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 4 }}
            transition={{ duration: reduceMotion ? 0.16 : 0.2, ease: [0.32, 0.72, 0, 1] }}
            className="apple-glass-sheet relative w-full max-w-md rounded-2xl border p-6 text-center"
            style={{
              borderColor: 'var(--ca-border)',
            }}
          >
        <button
          type="button"
          onClick={handleDismiss}
          className="absolute top-4 right-4 text-muted hover:text-primary transition-colors"
          aria-label="Dismiss session expired alert"
        >
          <X size={18} />
        </button>

        <div className="flex justify-center mb-4">
          <div className="p-3 rounded-xl bg-amber-500/10 text-amber-500 border border-amber-500/20">
            <Clock size={28} />
          </div>
        </div>

        <h3 id="session-expired-title" className="text-lg font-semibold font-display text-primary mb-2">
          Session Expired
        </h3>

        <p className="text-xs text-muted leading-relaxed mb-6">
          Your authenticated session has ended. To ensure your submissions, workspace drafts, and account data remain secure, please sign in again.
        </p>

        <div className="flex flex-col sm:flex-row gap-2 justify-center">
          <button
            type="button"
            onClick={handleReLogin}
            className="btn-primary flex items-center justify-center gap-2 py-2 px-5 text-xs font-semibold"
          >
            <LogIn size={14} />
            <span>Sign In Again</span>
          </button>
          <button
            type="button"
            onClick={handleDismiss}
            className="btn-secondary py-2 px-4 text-xs font-medium"
          >
            Continue as Guest
          </button>
        </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
