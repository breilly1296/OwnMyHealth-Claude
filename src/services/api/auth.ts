/**
 * Authentication API
 */

import {
  apiFetch,
  setAuthToken,
  clearAuthToken,
  refreshSession,
  getAuthToken,
} from './client';
import type { ApiError, SessionUser } from './client';

export interface LoginCredentials {
  email: string;
  password: string;
}

export interface RegisterData {
  email: string;
  password: string;
  firstName?: string;
  lastName?: string;
  // OMH-L03: the API requires an affirmative consent flag; the register form
  // only submits after the required Terms + Privacy checkbox is checked.
  acceptedTerms: boolean;
}

export interface AuthResponse {
  token?: string;
  user: {
    id: string;
    email: string;
    role: string;
  };
}

export const authApi = {
  async login(credentials: LoginCredentials): Promise<AuthResponse> {
    const response = await apiFetch<AuthResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(credentials),
    });
    if (response.data.token) {
      setAuthToken(response.data.token);
    }
    return response.data;
  },

  async register(data: RegisterData): Promise<AuthResponse> {
    const response = await apiFetch<AuthResponse>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    if (response.data.token) {
      setAuthToken(response.data.token);
    }
    return response.data;
  },

  async logout(): Promise<void> {
    try {
      await apiFetch('/auth/logout', { method: 'POST' });
    } finally {
      clearAuthToken();
    }
  },

  /**
   * Revoke every session for the current user (all devices/browsers), not just
   * this one. Backed by POST /auth/logout-all, which deletes all refresh-token
   * sessions and blacklists outstanding access tokens. The local token is
   * cleared regardless of the request outcome.
   */
  async logoutAll(): Promise<void> {
    try {
      await apiFetch('/auth/logout-all', { method: 'POST' });
    } finally {
      clearAuthToken();
    }
  },

  async getCurrentUser(): Promise<{ id: string; email: string; role: string }> {
    const response = await apiFetch<{ id: string; email: string; role: string }>('/auth/me');
    return response.data;
  },

  async demoLogin(): Promise<AuthResponse> {
    const response = await apiFetch<AuthResponse>('/auth/demo', { method: 'POST' });
    if (response.data.token) {
      setAuthToken(response.data.token);
    }
    return response.data;
  },

  /**
   * Rotate the session and report who it belongs to. `user` is present when
   * the API sends it with the new token (it does since the one-request
   * restore); callers fall back to getCurrentUser() when it is absent.
   * Rejects with `status: 0` / `code: 'NETWORK_ERROR'` when the server could
   * not be reached, so the caller can tell that from "no session".
   */
  async refreshToken(): Promise<{ token?: string; user?: SessionUser }> {
    // Single-flighted through the client's shared refresh promise. The refresh
    // token is SINGLE-USE (server-side rotation): two parallel raw POSTs — e.g.
    // React StrictMode double-mounting the AuthContext boot effect, or two tabs
    // restoring at once — race the rotation, and the loser lands in the
    // server's reuse branch and 401s, flakily logging the user out on reload.
    // refreshSession dedupes concurrent callers onto one request and stores
    // the new access token itself.
    const outcome = await refreshSession();
    if (!outcome.ok) {
      if (outcome.unreachable) {
        throw {
          message: 'Unable to reach the server',
          code: 'NETWORK_ERROR',
          status: 0,
        } as ApiError;
      }
      throw new Error('Refresh token invalid or expired');
    }
    return { token: getAuthToken() ?? undefined, user: outcome.user };
  },

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    await apiFetch('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    });
  },

  /**
   * Request a change of the account email. Re-authenticates with the current
   * password; on success the backend emails a confirmation link to the new
   * address (and a security notice to the old). The change is not applied until
   * the link is confirmed via confirmEmailChange().
   */
  async requestEmailChange(newEmail: string, currentPassword: string): Promise<{ message: string }> {
    const response = await apiFetch<{ message: string }>('/auth/change-email', {
      method: 'POST',
      body: JSON.stringify({ newEmail, currentPassword }),
    });
    return response.data;
  },

  /**
   * Confirm a pending email change from the tokenized link. The backend swaps
   * the address and revokes all sessions, so the user must log in again.
   */
  async confirmEmailChange(token: string): Promise<{ message: string }> {
    const response = await apiFetch<{ message: string }>(
      `/auth/confirm-email-change?token=${encodeURIComponent(token)}`
    );
    return response.data;
  },

  async verifyEmail(token: string): Promise<{ message: string }> {
    const response = await apiFetch<{ message: string }>(`/auth/verify-email?token=${encodeURIComponent(token)}`);
    return response.data;
  },

  async forgotPassword(email: string): Promise<{ message: string }> {
    const response = await apiFetch<{ message: string }>('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
    return response.data;
  },

  async resetPassword(token: string, newPassword: string): Promise<{ message: string }> {
    const response = await apiFetch<{ message: string }>('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ token, newPassword }),
    });
    return response.data;
  },

  async resendVerification(email: string): Promise<{ message: string }> {
    const response = await apiFetch<{ message: string }>('/auth/resend-verification', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
    return response.data;
  },
};
