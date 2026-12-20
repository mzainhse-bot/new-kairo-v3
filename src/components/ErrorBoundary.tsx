import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error?.message || 'حدث خطأ غير متوقع.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('ErrorBoundary caught error:', error, info);
  }

  private getFriendlyMessage(raw: string): string {
    try {
      const parsed = JSON.parse(raw) as { error?: string; operationType?: string; path?: string };
      if (parsed.error?.includes('Missing or insufficient permissions')) {
        return `لا توجد صلاحية كافية لتنفيذ العملية (${parsed.operationType || 'read'} على ${parsed.path || 'Firestore'}). تأكد من تسجيل الدخول بحساب المشرف المعتمد.`;
      }
      if (parsed.error?.includes('Quota exceeded')) {
        return 'تم الوصول إلى الحد اليومي المجاني لقاعدة البيانات (Quota exceeded). سيتم تجديد الحصة تلقائياً غداً.';
      }
      return parsed.error || raw;
    } catch {
      return raw;
    }
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-[#f4f6f9] flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-white border border-slate-200 rounded-xl p-8 text-center">
          <div className="mx-auto w-12 h-12 rounded-full bg-red-50 text-red-700 flex items-center justify-center mb-4">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-bold text-slate-900 mb-2">تعذّر إكمال الطلب</h1>
          <p className="text-sm text-slate-600 leading-relaxed mb-6">
            {this.getFriendlyMessage(this.state.errorMessage)}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#0f2a4d] text-white text-sm font-semibold rounded-lg hover:bg-[#0a1f3a] transition-colors cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            إعادة تحميل الصفحة
          </button>
        </div>
      </div>
    );
  }
}
