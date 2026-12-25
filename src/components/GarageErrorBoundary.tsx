import React, { type ErrorInfo, type ReactNode } from 'react';
import { reportClientError } from '../services/errorReporting';
import { Button } from './ui';
import '../styles/GarageError.css';

type DiagnosticEntry = {
  source: string;
  message: string;
  stack?: string;
  timestamp: string;
};

type State = {
  error: Error | null;
  componentStack: string;
  copied: boolean;
  copyFailed: boolean;
  retryKey: number;
};

const MAX_DIAGNOSTICS = 5;
const MAX_TEXT_LENGTH = 4000;

function safeText(value: unknown, maxLength = MAX_TEXT_LENGTH): string {
  return String(value ?? 'Unknown error')
    .replace(/([?&](?:token|access_token|id_token|api_key|key|password)=)[^&\\s]*/gi, '$1[REDACTED]')
    .replace(/Bearer\\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .slice(0, maxLength);
}

function getErrorDetails(error: unknown): { message: string; stack?: string } {
  if (error instanceof Error) {
    return { message: safeText(error.message), stack: safeText(error.stack ?? '', 8000) };
  }
  return { message: safeText(error) };
}

export default class GarageErrorBoundary extends React.Component<
  { children: ReactNode },
  State
> {
  state: State = {
    error: null,
    componentStack: '',
    copied: false,
    copyFailed: false,
    retryKey: 0,
  };

  private diagnostics: DiagnosticEntry[] = [];

  componentDidMount() {
    window.addEventListener('error', this.handleWindowError);
    window.addEventListener('unhandledrejection', this.handleUnhandledRejection);
  }

  componentWillUnmount() {
    window.removeEventListener('error', this.handleWindowError);
    window.removeEventListener('unhandledrejection', this.handleUnhandledRejection);
  }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error, copied: false, copyFailed: false };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    const componentStack = safeText(info.componentStack ?? '', 8000);
    this.setState({ componentStack });
    this.addDiagnostic('react-render', error);
    reportClientError({ source: 'react-render', error, componentStack });
    console.error('[Garage Error Boundary]', error, info.componentStack);
  }

  private addDiagnostic = (source: string, error: unknown) => {
    const details = getErrorDetails(error);
    this.diagnostics = [
      ...this.diagnostics,
      { source, ...details, timestamp: new Date().toISOString() },
    ].slice(-MAX_DIAGNOSTICS);
  };

  private handleWindowError = (event: ErrorEvent) => {
    this.addDiagnostic('window.error', event.error ?? event.message);
  };

  private handleUnhandledRejection = (event: PromiseRejectionEvent) => {
    this.addDiagnostic('unhandledrejection', event.reason);
  };

  private buildReport = () => {
    const error = this.state.error;
    const details = getErrorDetails(error);
    const report = {
      reportType: 'OilReminder Garage diagnostic',
      capturedAt: new Date().toISOString(),
      app: {
        version: __APP_VERSION__,
        commit: __APP_COMMIT__,
        buildTime: __APP_BUILD_TIME__,
      },
      environment: {
        page: window.location.pathname,
        userAgent: navigator.userAgent,
        platform: navigator.platform,
        language: navigator.language,
        online: navigator.onLine,
      },
      error: {
        name: error?.name ?? 'Error',
        message: details.message,
        stack: details.stack,
        componentStack: this.state.componentStack,
      },
      recentRuntimeErrors: this.diagnostics,
    };

    return JSON.stringify(report, null, 2);
  };

  private handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(this.buildReport());
      this.setState({ copied: true, copyFailed: false });
    } catch {
      this.setState({ copied: false, copyFailed: true });
    }
  };

  private handleRetry = () => {
    this.diagnostics = [];
    this.setState((state) => ({
      error: null,
      componentStack: '',
      copied: false,
      copyFailed: false,
      retryKey: state.retryKey + 1,
    }));
  };

  render() {
    if (this.state.error) {
      return (
        <main className="garage-error" role="alert">
          <div className="garage-error-card">
            <div className="garage-error-icon" aria-hidden="true">⚠️</div>
            <h1>Không thể mở Gara</h1>
            <p>
              Đã xảy ra lỗi khi tải màn hình Gara. Dữ liệu của bạn không bị xóa.
              Bạn có thể thử tải lại riêng màn hình này hoặc sao chép báo cáo lỗi
              để gửi hỗ trợ.
            </p>
            <div className="garage-error-actions">
              <Button variant="primary" className="btn-primary" onClick={this.handleRetry}>
                Thử tải lại Gara
              </Button>
              <Button variant="secondary" className="btn-secondary" onClick={this.handleCopy}>
                Sao chép báo cáo lỗi
              </Button>
            </div>
            {this.state.copied && <p className="garage-error-feedback">Đã sao chép báo cáo.</p>}
            {this.state.copyFailed && (
              <p className="garage-error-feedback" role="status">
                Không thể tự sao chép. Hãy thử lại hoặc kiểm tra quyền Clipboard của trình duyệt.
              </p>
            )}
            <details className="garage-error-details">
              <summary>Thông tin lỗi</summary>
              <p>{safeText(this.state.error.message, 500)}</p>
              <p>Phiên bản: {__APP_VERSION__} · Commit: {__APP_COMMIT__}</p>
            </details>
          </div>
        </main>
      );
    }

    return <React.Fragment key={this.state.retryKey}>{this.props.children}</React.Fragment>;
  }
}
