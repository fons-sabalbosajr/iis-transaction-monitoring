import { useCallback, useEffect, useMemo, useState } from 'react';
import Swal from 'sweetalert2';
import { authApi, getApiMessage } from '../services/api.js';
import { clearAllBrowserStorage, secureStorage } from '../utils/secureStorage.js';
import { AuthContext } from './authContextValue.js';
import { useTheme } from './ThemeContext.jsx';

const storeUserProfile = (user) =>
  secureStorage.setItem('userProfile', {
    name: user.name,
    email: user.email,
    role: user.role,
    accessPolicy: user.accessPolicy || {},
    preferences: user.preferences || {},
    approvalStatus: user.approvalStatus || 'approved'
  });

export const AuthProvider = ({ children }) => {
  const { applySettings } = useTheme();
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const applyUserTheme = useCallback((profile) => {
    const settings = profile?.preferences?.themeSettings;
    if (!settings || typeof settings !== 'object') return;
    const mode = settings.mode === 'dark' ? 'dark' : 'light';
    const palette = settings.palette && typeof settings.palette === 'object' ? settings.palette : null;
    if (palette) applySettings(mode, palette);
  }, [applySettings]);

  const refreshUser = useCallback(async () => {
    try {
      const { data } = await authApi.me();
      setUser(data.user);
      applyUserTheme(data.user);
      await storeUserProfile(data.user);
    } catch {
      setUser(null);
      secureStorage.removeItem('userProfile');
    } finally {
      setLoading(false);
    }
  }, [applyUserTheme]);

  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  // Returns { requiresVerification, email } if verification needed, otherwise the user object
  const register = useCallback(async (payload) => {
    const { data } = await authApi.register(payload);
    if (data.pendingApproval) {
      return { pendingApproval: true, email: data.email };
    }
    if (data.requiresVerification) {
      return { requiresVerification: true, email: data.email };
    }
    setUser(data.user);
    applyUserTheme(data.user);
    await storeUserProfile(data.user);
    return data.user;
  }, [applyUserTheme]);

  // Throws error with .requiresVerification + .email if not yet verified
  const login = useCallback(async (payload) => {
    try {
      const { data } = await authApi.login(payload);
      setUser(data.user);
      applyUserTheme(data.user);
      await storeUserProfile(data.user);
      return data.user;
    } catch (error) {
      if (error.response?.status === 403 && error.response?.data?.requiresVerification) {
        const verError = new Error('REQUIRES_VERIFICATION');
        verError.email = error.response.data.email;
        verError.requiresVerification = true;
        throw verError;
      }
      if (error.response?.status === 403 && error.response?.data?.pendingApproval) {
        const approvalError = new Error('PENDING_APPROVAL');
        approvalError.email = error.response.data.email;
        approvalError.pendingApproval = true;
        approvalError.message = error.response.data.message;
        throw approvalError;
      }
      throw error;
    }
  }, [applyUserTheme]);

  const loginGuest = useCallback(async () => {
    const { data } = await authApi.guestLogin();
    setUser(data.user);
    applyUserTheme(data.user);
    await storeUserProfile(data.user);
    return data.user;
  }, [applyUserTheme]);

  // Called after the user enters the 6-digit code
  const verifyEmail = useCallback(async (email, code) => {
    const { data } = await authApi.verifyEmail({ email, code });
    setUser(data.user);
    applyUserTheme(data.user);
    await storeUserProfile(data.user);
    return data.user;
  }, [applyUserTheme]);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch (error) {
      Swal.fire('Logout notice', getApiMessage(error, 'The session was cleared locally.'), 'info');
    } finally {
      setUser(null);
      clearAllBrowserStorage();
    }
  }, []);

  const value = useMemo(
    () => ({
      user,
      loading,
      isAuthenticated: Boolean(user),
      login,
      loginGuest,
      register,
      verifyEmail,
      logout,
      refreshUser
    }),
    [loading, login, loginGuest, logout, refreshUser, register, user, verifyEmail]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};


