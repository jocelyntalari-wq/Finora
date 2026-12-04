export type LanguageCode = 'en' | 'te' | 'hi';

export type FinancialCategory = 'Student' | 'Entrepreneur' | 'Employee' | 'Household';

export type TransactionType =
  | 'Income'
  | 'Expense'
  | 'Internal Transfer'
  | 'Refund'
  | 'Loan Received'
  | 'Loan Repayment'
  | 'Savings Contribution'
  | 'Investment Contribution';

export type ClassificationStatus = 'pending' | 'accepted' | 'manual' | 'skipped';

export interface UserProfile {
  user_id: string;
  email: string;
  full_name: string;
  preferred_language: LanguageCode;
  currency: string;
  financial_category: FinancialCategory;
  occupation: string;
  income_frequency: 'monthly' | 'weekly' | 'irregular' | 'allowance';
  onboarding_completed: boolean;
  theme: 'light' | 'slate';
  created_at: string;
}

export interface Category {
  category_id: string;
  category_name: string;
  category_type: 'income' | 'expense' | 'both';
  financial_category: FinancialCategory | 'All';
  icon: string;
  is_default: boolean;
}

export interface Transaction {
  transaction_id: string;
  user_id: string;
  title: string;
  amount: string; // Decimal string for precision
  transaction_type: TransactionType;
  category_id: string | null;
  category_name?: string;
  transaction_date: string;
  payment_method: string;
  description: string;
  notes: string;
  source: 'manual' | 'statement' | 'ocr' | 'household';
  import_reference: string | null;
  classification_status: ClassificationStatus;
  suggested_category_id: string | null;
  receipt_document_id: string | null;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
}

export interface Budget {
  budget_id: string;
  user_id: string;
  category_id: string;
  category_name?: string;
  budget_name: string;
  budget_amount: string;
  start_date: string;
  end_date: string;
  alert_threshold: number; // e.g., 80 for 80%
  rollover_enabled: boolean;
  status: 'active' | 'paused' | 'completed';
  spent_amount?: string;
  remaining_amount?: string;
  percent_used?: number;
}

export interface Goal {
  goal_id: string;
  user_id: string;
  goal_name: string;
  target_amount: string;
  saved_amount: string;
  target_date: string;
  priority: 'high' | 'medium' | 'low';
  status: 'active' | 'paused' | 'completed';
  description: string;
  progress_percent?: number;
  created_at: string;
}

export interface WishlistItem {
  wishlist_id: string;
  user_id: string;
  item_name: string;
  description: string;
  price: string;
  image_path: string | null;
  priority: 'high' | 'medium' | 'low';
  target_date: string | null;
  status: 'wanted' | 'purchased' | 'converted_to_goal';
  converted_goal_id: string | null;
}

export interface EmergencyFund {
  emergency_id: string;
  user_id: string;
  target_amount: string;
  current_amount: string;
  updated_at: string;
}

export interface Bill {
  bill_id: string;
  user_id: string;
  bill_name: string;
  bill_category: string;
  amount: string;
  due_date: string;
  frequency: 'monthly' | 'quarterly' | 'yearly' | 'one_time';
  status: 'Upcoming' | 'Due Today' | 'Overdue' | 'Paid';
  reminder_enabled: boolean;
  is_essential: boolean;
}

export interface Loan {
  loan_id: string;
  user_id: string;
  loan_name: string;
  loan_type: 'Education' | 'Personal' | 'Home' | 'Vehicle' | 'Credit Card' | 'Family Borrowing' | 'Personal Lending';
  principal_amount: string;
  interest_rate: string; // Annual %
  emi_amount: string;
  payment_frequency: 'monthly' | 'quarterly' | 'custom';
  outstanding_balance: string;
  start_date: string;
  status: 'active' | 'closed';
}

export interface Asset {
  asset_id: string;
  user_id: string;
  asset_name: string;
  asset_type: 'Bank Balance' | 'Cash' | 'Savings' | 'Fixed Deposit' | 'Investment' | 'Gold' | 'Property' | 'Other';
  recorded_value: string;
  valuation_date: string;
}

export interface Liability {
  liability_id: string;
  user_id: string;
  liability_name: string;
  liability_type: 'Loan' | 'Credit Card Due' | 'Outstanding EMI' | 'Other Debt';
  outstanding_amount: string;
  recorded_date: string;
}

export interface Investment {
  investment_id: string;
  user_id: string;
  instrument_name: string;
  investment_type: 'Mutual Fund' | 'Stock' | 'Fixed Deposit' | 'Gold' | 'PPF' | 'Other';
  invested_amount: string;
  current_value: string;
  units: string;
  purchase_date: string;
  is_simulated_quote: boolean;
}

export interface Household {
  household_id: string;
  owner_user_id: string;
  household_name: string;
  created_at: string;
  role?: 'owner' | 'member';
  permission_level?: 'admin' | 'editor' | 'viewer';
}

export interface HouseholdMember {
  member_id: string;
  household_id: string;
  user_id: string | null;
  member_name: string;
  member_email: string;
  role: 'owner' | 'member';
  permission_level: 'admin' | 'editor' | 'viewer';
  invitation_status: 'accepted' | 'pending';
}

export interface SharedExpense {
  shared_expense_id: string;
  household_id: string;
  paid_by_member_id: string;
  paid_by_name?: string;
  title: string;
  total_amount: string;
  split_method: 'equal' | 'custom' | 'percentage';
  expense_date: string;
  splits: Array<{ member_id: string; member_name: string; share_amount: string }>;
}

export interface SafeToSpendBreakdown {
  availableFunds: string;
  upcomingBills: string;
  remainingEssentialExpenses: string;
  plannedEmiCommitments: string;
  plannedSavingsContributions: string;
  safeToSpend: string;
  notes: string[];
}

export interface HealthScoreResult {
  score: number | null;
  status: 'calculated' | 'insufficient_data';
  disclaimer: string;
  factors: Array<{
    name: string;
    weight: number;
    score: number;
    maxScore: number;
    detail: string;
  }>;
}
