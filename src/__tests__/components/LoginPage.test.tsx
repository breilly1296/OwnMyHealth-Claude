/**
 * LoginPage Component Tests
 *
 * Tests the login form rendering, validation, submission, and error handling.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import LoginPage from '../../components/auth/LoginPage';

describe('LoginPage', () => {
  const mockOnLogin = vi.fn();
  const mockOnDemoLogin = vi.fn();
  const mockOnSwitchToRegister = vi.fn();

  const defaultProps = {
    onLogin: mockOnLogin,
    onDemoLogin: mockOnDemoLogin,
    onSwitchToRegister: mockOnSwitchToRegister,
    error: null,
    isLoading: false,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Rendering', () => {
    it('should render the login form', () => {
      render(<LoginPage {...defaultProps} />);

      expect(screen.getByRole('heading', { name: /welcome back/i })).toBeInTheDocument();
      expect(screen.getByLabelText(/email address/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/^password/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /sign in/i })).toBeInTheDocument();
    });

    it('should render the OwnMyHealth branding', () => {
      render(<LoginPage {...defaultProps} />);

      // Multiple OwnMyHealth elements exist (desktop branding panel + mobile header)
      const brandingElements = screen.getAllByText(/ownmyhealth/i);
      expect(brandingElements.length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText(/personal health platform/i).length).toBeGreaterThanOrEqual(1);
    });

    it('should render the demo login button when onDemoLogin is provided', () => {
      render(<LoginPage {...defaultProps} />);

      expect(screen.getByRole('button', { name: /try demo account/i })).toBeInTheDocument();
    });

    it('should not render the demo login button when onDemoLogin is not provided', () => {
      render(<LoginPage {...defaultProps} onDemoLogin={undefined} />);

      expect(screen.queryByRole('button', { name: /try demo account/i })).not.toBeInTheDocument();
    });

    it('should render the register link', () => {
      render(<LoginPage {...defaultProps} />);

      expect(screen.getByText(/don't have an account\?/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /create one/i })).toBeInTheDocument();
    });

    it('should render the security notice', () => {
      render(<LoginPage {...defaultProps} />);

      expect(screen.getByText(/256-bit encrypted.*your health data stays private/i)).toBeInTheDocument();
    });
  });

  describe('Form Validation', () => {
    it('should show error when email is empty', async () => {
      render(<LoginPage {...defaultProps} />);

      const submitButton = screen.getByRole('button', { name: /sign in/i });
      // Submit the form directly: jsdom enforces HTML5 `required` on a
      // click-submit, short-circuiting before the component's own validation
      // runs. Mirrors the invalid-email test below.
      const form = submitButton.closest('form');
      if (form) {
        fireEvent.submit(form);
      }

      await waitFor(() => {
        expect(screen.getByText(/email is required/i)).toBeInTheDocument();
      });

      expect(mockOnLogin).not.toHaveBeenCalled();
    });

    it('should show error when password is empty', async () => {
      render(<LoginPage {...defaultProps} />);

      const emailInput = screen.getByLabelText(/email address/i);
      await userEvent.type(emailInput, 'test@example.com');

      const submitButton = screen.getByRole('button', { name: /sign in/i });
      const form = submitButton.closest('form');
      if (form) {
        fireEvent.submit(form);
      }

      await waitFor(() => {
        expect(screen.getByText(/password is required/i)).toBeInTheDocument();
      });

      expect(mockOnLogin).not.toHaveBeenCalled();
    });

    it('should show error for invalid email format', async () => {
      render(<LoginPage {...defaultProps} />);

      const emailInput = screen.getByLabelText(/email address/i);
      const passwordInput = screen.getByLabelText(/^password/i);
      const form = emailInput.closest('form');

      // Use fireEvent to set values
      fireEvent.change(emailInput, { target: { value: 'invalid-email' } });
      fireEvent.change(passwordInput, { target: { value: 'password123' } });

      // Submit the form directly to bypass HTML5 validation
      if (form) {
        fireEvent.submit(form);
      }

      await waitFor(() => {
        expect(screen.getByText(/please enter a valid email address/i)).toBeInTheDocument();
      });

      expect(mockOnLogin).not.toHaveBeenCalled();
    });

    it('should clear local error when retrying submission', async () => {
      render(<LoginPage {...defaultProps} />);

      // First, trigger validation error
      const submitButton = screen.getByRole('button', { name: /sign in/i });
      const form = submitButton.closest('form');
      if (form) {
        fireEvent.submit(form);
      }

      await waitFor(() => {
        expect(screen.getByText(/email is required/i)).toBeInTheDocument();
      });

      // Now fill in fields properly
      const emailInput = screen.getByLabelText(/email address/i);
      const passwordInput = screen.getByLabelText(/^password/i);

      await userEvent.type(emailInput, 'test@example.com');
      await userEvent.type(passwordInput, 'password123');

      mockOnLogin.mockResolvedValue(undefined);
      if (form) {
        fireEvent.submit(form);
      }

      await waitFor(() => {
        expect(screen.queryByText(/email is required/i)).not.toBeInTheDocument();
      });
    });
  });

  describe('Form Submission', () => {
    it('should call onLogin with correct credentials', async () => {
      mockOnLogin.mockResolvedValue(undefined);
      render(<LoginPage {...defaultProps} />);

      const emailInput = screen.getByLabelText(/email address/i);
      const passwordInput = screen.getByLabelText(/^password/i);

      await userEvent.type(emailInput, 'test@example.com');
      await userEvent.type(passwordInput, 'mypassword123');

      const submitButton = screen.getByRole('button', { name: /sign in/i });
      fireEvent.click(submitButton);

      await waitFor(() => {
        expect(mockOnLogin).toHaveBeenCalledWith('test@example.com', 'mypassword123');
      });
    });

    it('should call onDemoLogin when demo button is clicked', async () => {
      mockOnDemoLogin.mockResolvedValue(undefined);
      render(<LoginPage {...defaultProps} />);

      const demoButton = screen.getByRole('button', { name: /try demo account/i });
      fireEvent.click(demoButton);

      await waitFor(() => {
        expect(mockOnDemoLogin).toHaveBeenCalled();
      });
    });

    it('should call onSwitchToRegister when register link is clicked', () => {
      render(<LoginPage {...defaultProps} />);

      const registerLink = screen.getByRole('button', { name: /create one/i });
      fireEvent.click(registerLink);

      expect(mockOnSwitchToRegister).toHaveBeenCalled();
    });

    it('should handle login error gracefully', async () => {
      mockOnLogin.mockRejectedValue(new Error('Network error'));
      render(<LoginPage {...defaultProps} />);

      const emailInput = screen.getByLabelText(/email address/i);
      const passwordInput = screen.getByLabelText(/^password/i);

      await userEvent.type(emailInput, 'test@example.com');
      await userEvent.type(passwordInput, 'password123');

      const submitButton = screen.getByRole('button', { name: /sign in/i });

      // Should not throw
      fireEvent.click(submitButton);

      await waitFor(() => {
        expect(mockOnLogin).toHaveBeenCalled();
      });
    });

    it('should handle demo login error gracefully', async () => {
      mockOnDemoLogin.mockRejectedValue(new Error('Demo unavailable'));
      render(<LoginPage {...defaultProps} />);

      const demoButton = screen.getByRole('button', { name: /try demo account/i });

      // Should not throw
      fireEvent.click(demoButton);

      await waitFor(() => {
        expect(mockOnDemoLogin).toHaveBeenCalled();
      });
    });
  });

  describe('Error Display', () => {
    it('should display error message from props', () => {
      render(<LoginPage {...defaultProps} error="Invalid credentials" />);

      expect(screen.getByText(/invalid credentials/i)).toBeInTheDocument();
    });

    it('should display local validation error over prop error', async () => {
      render(<LoginPage {...defaultProps} error="Server error" />);

      const submitButton = screen.getByRole('button', { name: /sign in/i });
      const form = submitButton.closest('form');
      if (form) {
        fireEvent.submit(form);
      }

      await waitFor(() => {
        expect(screen.getByText(/email is required/i)).toBeInTheDocument();
      });
    });
  });

  describe('Loading State', () => {
    it('makes the inputs read-only, not disabled, while signing in', () => {
      render(<LoginPage {...defaultProps} isLoading={true} />);

      // Disabling the focused input drops keyboard focus to the document;
      // read-only keeps it where the user was.
      const email = screen.getByLabelText(/email address/i);
      const password = screen.getByLabelText(/^password/i);
      expect(email).not.toBeDisabled();
      expect(password).not.toBeDisabled();
      expect(email).toHaveAttribute('readonly');
      expect(password).toHaveAttribute('readonly');
    });

    it('ignores a second submit while one is in flight', () => {
      render(<LoginPage {...defaultProps} isLoading={true} />);

      fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'a@b.co' } });
      fireEvent.submit(screen.getByLabelText(/email address/i).closest('form')!);

      expect(mockOnLogin).not.toHaveBeenCalled();
    });

    it('should disable submit button when loading', () => {
      render(<LoginPage {...defaultProps} isLoading={true} />);

      expect(screen.getByRole('button', { name: /signing in/i })).toBeDisabled();
    });

    it('should show loading indicator when loading', () => {
      render(<LoginPage {...defaultProps} isLoading={true} />);

      expect(screen.getByText(/signing in/i)).toBeInTheDocument();
    });

    it('should disable demo button when loading', () => {
      render(<LoginPage {...defaultProps} isLoading={true} />);

      expect(screen.getByRole('button', { name: /try demo account/i })).toBeDisabled();
    });
  });

  describe('Password Visibility Toggle', () => {
    it('should toggle password visibility', async () => {
      render(<LoginPage {...defaultProps} />);

      const passwordInput = screen.getByLabelText(/^password/i);
      expect(passwordInput).toHaveAttribute('type', 'password');

      // Find the toggle button (eye icon)
      const toggleButton = passwordInput.parentElement?.querySelector('button');
      expect(toggleButton).toBeInTheDocument();

      if (toggleButton) {
        fireEvent.click(toggleButton);
        expect(passwordInput).toHaveAttribute('type', 'text');

        fireEvent.click(toggleButton);
        expect(passwordInput).toHaveAttribute('type', 'password');
      }
    });
  });

  describe('Form Input Behavior', () => {
    it('should update email value on input', async () => {
      render(<LoginPage {...defaultProps} />);

      const emailInput = screen.getByLabelText(/email address/i);
      await userEvent.type(emailInput, 'test@example.com');

      expect(emailInput).toHaveValue('test@example.com');
    });

    it('should update password value on input', async () => {
      render(<LoginPage {...defaultProps} />);

      const passwordInput = screen.getByLabelText(/^password/i);
      await userEvent.type(passwordInput, 'mypassword');

      expect(passwordInput).toHaveValue('mypassword');
    });

    it('should have correct autocomplete attributes', () => {
      render(<LoginPage {...defaultProps} />);

      const emailInput = screen.getByLabelText(/email address/i);
      const passwordInput = screen.getByLabelText(/^password/i);

      expect(emailInput).toHaveAttribute('autocomplete', 'email');
      expect(passwordInput).toHaveAttribute('autocomplete', 'current-password');
    });

    it('should trim email whitespace on submit', async () => {
      mockOnLogin.mockResolvedValue(undefined);
      render(<LoginPage {...defaultProps} />);

      const emailInput = screen.getByLabelText(/email address/i);
      const passwordInput = screen.getByLabelText(/^password/i);

      // Type email with leading/trailing spaces - validation uses trim()
      await userEvent.type(emailInput, '  test@example.com  ');
      await userEvent.type(passwordInput, 'password123');

      const submitButton = screen.getByRole('button', { name: /sign in/i });
      fireEvent.click(submitButton);

      await waitFor(() => {
        expect(mockOnLogin).toHaveBeenCalledWith('test@example.com', 'password123');
      });
    });
  });

  describe('Validation in a real browser flow', () => {
    it('leaves validation to the page, not the browser', () => {
      render(<LoginPage {...defaultProps} />);

      // Without noValidate the browser's own bubbles pre-empt the submit and
      // the inline messages below never run.
      expect(screen.getByLabelText(/email address/i).closest('form')).toHaveAttribute('novalidate');
    });

    it('shows both problems inline, links them to the fields, and focuses the first', async () => {
      const user = userEvent.setup();
      render(<LoginPage {...defaultProps} />);

      await user.click(screen.getByRole('button', { name: /sign in/i }));

      const email = screen.getByLabelText(/email address/i);
      const password = screen.getByLabelText(/^password/i);
      expect(email).toHaveAttribute('aria-invalid', 'true');
      expect(email).toHaveAccessibleDescription('Email is required');
      expect(password).toHaveAttribute('aria-invalid', 'true');
      expect(password).toHaveAccessibleDescription('Password is required');
      expect(email).toHaveFocus();
      expect(mockOnLogin).not.toHaveBeenCalled();
    });

    it('focuses the password when only the password is missing', async () => {
      const user = userEvent.setup();
      render(<LoginPage {...defaultProps} />);

      await user.type(screen.getByLabelText(/email address/i), 'test@example.com');
      await user.click(screen.getByRole('button', { name: /sign in/i }));

      expect(screen.getByLabelText(/^password/i)).toHaveFocus();
      expect(screen.getByLabelText(/email address/i)).not.toHaveAttribute('aria-invalid');
    });
  });

  describe('After a failed sign-in', () => {
    const fillAndSubmit = async () => {
      const user = userEvent.setup();
      await user.type(screen.getByLabelText(/email address/i), 'test@example.com');
      await user.type(screen.getByLabelText(/^password/i), 'password123');
      await user.click(screen.getByRole('button', { name: /sign in/i }));
      return user;
    };

    it('keeps the email, clears the password and returns focus to it on wrong credentials', async () => {
      mockOnLogin.mockRejectedValue({ status: 401, code: 'UNAUTHORIZED', message: 'Invalid email or password' });
      render(<LoginPage {...defaultProps} />);

      await fillAndSubmit();

      const password = screen.getByLabelText(/^password/i);
      await waitFor(() => expect(password).toHaveValue(''));
      expect(screen.getByLabelText(/email address/i)).toHaveValue('test@example.com');
      expect(password).toHaveFocus();
    });

    it('keeps a typed password when the failure was the network, not the credentials', async () => {
      mockOnLogin.mockRejectedValue({ status: 0, code: 'NETWORK_ERROR', message: 'Unable to connect' });
      render(<LoginPage {...defaultProps} />);

      await fillAndSubmit();

      await waitFor(() => expect(mockOnLogin).toHaveBeenCalled());
      expect(screen.getByLabelText(/^password/i)).toHaveValue('password123');
    });

    it('offers to resend the verification email when the address is unverified', async () => {
      mockOnLogin.mockRejectedValue({ status: 403, code: 'EMAIL_NOT_VERIFIED', message: 'Email not verified' });
      const onResend = vi.fn().mockResolvedValue(undefined);
      render(<LoginPage {...defaultProps} onResendVerification={onResend} />);

      const user = await fillAndSubmit();
      await user.click(await screen.findByRole('button', { name: /resend verification email/i }));

      expect(onResend).toHaveBeenCalledWith('test@example.com');
      expect(await screen.findByRole('status')).toHaveTextContent(/verification email sent to test@example\.com/i);
    });

    it('does not offer a resend for an ordinary wrong password', async () => {
      mockOnLogin.mockRejectedValue({ status: 401, code: 'UNAUTHORIZED', message: 'Invalid email or password' });
      render(<LoginPage {...defaultProps} onResendVerification={vi.fn()} />);

      await fillAndSubmit();

      await waitFor(() => expect(mockOnLogin).toHaveBeenCalled());
      expect(screen.queryByRole('button', { name: /resend verification email/i })).not.toBeInTheDocument();
    });
  });

  describe('Structure', () => {
    it('has one page heading, and it is the sign-in heading', () => {
      render(<LoginPage {...defaultProps} />);

      const h1s = screen.getAllByRole('heading', { level: 1 });
      expect(h1s).toHaveLength(1);
      expect(h1s[0]).toHaveTextContent(/welcome back/i);
    });

    it('puts "Forgot password?" after the password field in tab order', () => {
      render(<LoginPage {...defaultProps} onForgotPassword={vi.fn()} />);

      const password = screen.getByLabelText(/^password/i);
      const forgot = screen.getByRole('button', { name: /forgot password/i });
      // Tab from email used to land on this link before the password field.
      expect(password.compareDocumentPosition(forgot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('makes no compliance or "never shared" claims', () => {
      render(<LoginPage {...defaultProps} />);

      expect(screen.queryByText(/hipaa/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/never shared/i)).not.toBeInTheDocument();
    });
  });

  describe('Accessibility', () => {
    it('should have properly labeled form inputs', () => {
      render(<LoginPage {...defaultProps} />);

      const emailInput = screen.getByLabelText(/email address/i);
      const passwordInput = screen.getByLabelText(/^password/i);

      expect(emailInput).toHaveAttribute('id', 'email');
      expect(passwordInput).toHaveAttribute('id', 'password');
    });

    it('should have correct input types', () => {
      render(<LoginPage {...defaultProps} />);

      const emailInput = screen.getByLabelText(/email address/i);
      expect(emailInput).toHaveAttribute('type', 'email');
    });
  });
});
