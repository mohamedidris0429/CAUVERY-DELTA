import { useEffect, useRef, useState } from 'react';
import { RecaptchaVerifier, type ConfirmationResult, type User } from 'firebase/auth';
import { Phone, ShieldCheck } from 'lucide-react';
import { auth } from '../lib/firebase.ts';
import { requestPhoneOtp, verifyPhoneOtp } from '../services/firestoreMobility.ts';

interface PhoneAuthWidgetProps {
  defaultRole: 'CUSTOMER' | 'DRIVER';
  onSignedIn: (user: User) => void;
  language: 'en' | 'ta';
}

export function PhoneAuthWidget({ defaultRole, onSignedIn, language }: PhoneAuthWidgetProps) {
  const [step, setStep] = useState<'PHONE' | 'OTP'>('PHONE');
  const [phoneInput, setPhoneInput] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [confirmationResult, setConfirmationResult] = useState<ConfirmationResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [cooldownSec, setCooldownSec] = useState(0);

  const recaptchaVerifierRef = useRef<RecaptchaVerifier | null>(null);
  const recaptchaContainerId = `recaptcha-container-${defaultRole.toLowerCase()}`;

  useEffect(() => {
    let timer: NodeJS.Timeout;
    if (cooldownSec > 0) {
      timer = setInterval(() => {
        setCooldownSec((prev) => Math.max(0, prev - 1));
      }, 1000);
    }
    return () => clearInterval(timer);
  }, [cooldownSec]);

  const getOrCreateVerifier = (): RecaptchaVerifier => {
    if (recaptchaVerifierRef.current) {
      return recaptchaVerifierRef.current;
    }
    const verifier = new RecaptchaVerifier(auth, recaptchaContainerId, {
      size: 'invisible',
      callback: () => {
        // reCAPTCHA solved
      },
      'expired-callback': () => {
        setErrorMsg('reCAPTCHA expired. Please try again.');
      },
    });
    recaptchaVerifierRef.current = verifier;
    return verifier;
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    const clean = phoneInput.replace(/\D/g, '');
    if (clean.length !== 10) {
      setErrorMsg('Please enter a valid 10-digit mobile number.');
      return;
    }

    setBusy(true);
    try {
      const verifier = getOrCreateVerifier();
      const fullPhone = `+91${clean}`;
      const conf = await requestPhoneOtp(fullPhone, verifier);
      setConfirmationResult(conf);
      setStep('OTP');
      setCooldownSec(60);
      setSuccessMsg(`OTP sent successfully to ${fullPhone}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send SMS OTP.';
      if (msg.includes('auth/quota-exceeded')) {
        setErrorMsg('SMS quota exceeded for Firebase Phone Auth. Check billing or use Google Sign-In.');
      } else {
        setErrorMsg(msg);
      }
      // Reset verifier on error
      if (recaptchaVerifierRef.current) {
        try {
          recaptchaVerifierRef.current.clear();
        } catch {}
        recaptchaVerifierRef.current = null;
      }
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!confirmationResult) {
      setErrorMsg('Session expired. Please request a new OTP.');
      setStep('PHONE');
      return;
    }

    const cleanOtp = otpInput.replace(/\D/g, '');
    if (cleanOtp.length < 6) {
      setErrorMsg('Enter the complete 6-digit SMS verification code.');
      return;
    }

    setBusy(true);
    try {
      const user = await verifyPhoneOtp(confirmationResult, cleanOtp);
      onSignedIn(user);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid or expired OTP.';
      if (msg.includes('auth/invalid-verification-code')) {
        setErrorMsg('Invalid verification code. Please check the SMS and re-enter.');
      } else if (msg.includes('auth/code-expired')) {
        setErrorMsg('Verification code has expired. Please request a new OTP.');
      } else {
        setErrorMsg(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Invisible reCAPTCHA container */}
      <div id={recaptchaContainerId} />

      {errorMsg && (
        <p className="text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg p-3 leading-relaxed">
          {errorMsg}
        </p>
      )}

      {successMsg && (
        <p className="text-xs font-medium text-teal-900 bg-teal-50 border border-teal-200 rounded-lg p-3">
          {successMsg}
        </p>
      )}

      {step === 'PHONE' ? (
        <form onSubmit={(e) => void handleSendOtp(e)} className="space-y-3">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              {language === 'ta' ? 'மொபைல் எண் (+91)' : 'Mobile Number (+91)'}
            </label>
            <div className="flex rounded-xl border border-slate-300 overflow-hidden bg-white focus-within:ring-2 focus-within:ring-teal-700">
              <span className="bg-slate-100 text-slate-700 font-bold px-3.5 py-2.5 text-xs flex items-center border-r border-slate-300">
                +91
              </span>
              <input
                type="tel"
                maxLength={10}
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value.replace(/\D/g, ''))}
                placeholder="98765 43210"
                className="flex-1 px-3.5 py-2.5 text-sm font-mono focus:outline-none"
              />
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              Enter 10-digit mobile number for Firebase SMS OTP verification.
            </p>
          </div>

          <button
            type="submit"
            disabled={busy || phoneInput.length !== 10}
            className={`w-full py-3 rounded-xl font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 text-white ${
              defaultRole === 'DRIVER' ? 'bg-slate-900 hover:bg-slate-800' : 'bg-teal-700 hover:bg-teal-800'
            }`}
          >
            <Phone className="w-4 h-4" />
            {busy ? 'Sending OTP...' : language === 'ta' ? 'OTP அனுப்பவும்' : 'Get SMS OTP'}
          </button>
        </form>
      ) : (
        <form onSubmit={(e) => void handleVerifyOtp(e)} className="space-y-3">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold text-slate-700">
                {language === 'ta' ? '6 இலக்க SMS OTP' : '6-Digit SMS Verification Code'}
              </label>
              <button
                type="button"
                onClick={() => {
                  setStep('PHONE');
                  setOtpInput('');
                }}
                className="text-[11px] text-teal-700 font-semibold hover:underline cursor-pointer"
              >
                Change Number
              </button>
            </div>
            <input
              type="text"
              maxLength={6}
              value={otpInput}
              onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, ''))}
              placeholder="123456"
              className="w-full px-4 py-3 text-center text-lg font-mono font-bold tracking-widest border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-700"
            />
          </div>

          <button
            type="submit"
            disabled={busy || otpInput.length < 6}
            className={`w-full py-3 rounded-xl font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 text-white ${
              defaultRole === 'DRIVER' ? 'bg-slate-900 hover:bg-slate-800' : 'bg-teal-700 hover:bg-teal-800'
            }`}
          >
            <ShieldCheck className="w-4 h-4" />
            {busy ? 'Verifying OTP...' : language === 'ta' ? 'உள்நுழைய சரிபார்க்கவும்' : 'Verify & Sign In'}
          </button>

          <div className="flex items-center justify-between pt-1 text-xs">
            <span className="text-slate-500">Didn&apos;t receive SMS?</span>
            <button
              type="button"
              disabled={cooldownSec > 0 || busy}
              onClick={(e) => void handleSendOtp(e)}
              className="font-semibold text-teal-700 hover:underline cursor-pointer disabled:opacity-50"
            >
              {cooldownSec > 0 ? `Resend OTP in ${cooldownSec}s` : 'Resend OTP'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
