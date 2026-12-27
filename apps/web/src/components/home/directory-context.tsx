'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { toHospitalWallTime } from '@/lib/hospital-timezone';

export type PublicDepartment = {
  _id: string;
  name: string;
  slug: string;
  description?: string;
  imageUrl?: string;
  sortOrder?: number;
};

export type PublicDoctorUser = { id: string; fullName: string };

export type PublicDoctor = {
  _id: string;
  doctorCode: string;
  user: PublicDoctorUser | null;
  departmentIds: { _id: string; name: string; slug: string; isActive: boolean }[];
  specialty: string;
  qualifications: string[];
  consultationFeeMinor: number;
  currency: string;
  bio: string;
  profileImageUrl?: string;
};

type DirectoryContextValue = {
  departments: PublicDepartment[];
  doctors: PublicDoctor[];
  loading: boolean;
  error: string;
  departmentFilter: string;
  setDepartmentFilter: (value: string) => void;
  requestDepartmentFilter: (departmentId: string) => void;
  quickDepartment: string;
  setQuickDepartment: (value: string) => void;
  quickDoctor: string;
  setQuickDoctor: (value: string) => void;
  quickDate: string;
  setQuickDate: (value: string) => void;
  modalDoctor: PublicDoctor | null;
  openDoctor: (doctor: PublicDoctor) => void;
  closeDoctor: () => void;
};

const DirectoryContext = createContext<DirectoryContextValue | null>(null);

export function DirectoryProvider({
  children,
  departments,
  doctors,
  loading,
  error,
}: {
  children: ReactNode;
  departments: PublicDepartment[];
  doctors: PublicDoctor[];
  loading: boolean;
  error: string;
}) {
  const [departmentFilter, setDepartmentFilter] = useState('all');
  const [quickDepartment, setQuickDepartment] = useState('all');
  const [quickDoctor, setQuickDoctor] = useState('all');
  const [quickDate, setQuickDate] = useState('');
  const [modalDoctor, setModalDoctor] = useState<PublicDoctor | null>(null);

  const requestDepartmentFilter = useCallback((departmentId: string) => {
    setDepartmentFilter(departmentId);
    window.setTimeout(() => {
      document.getElementById('featured-doctors')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 0);
  }, []);

  const openDoctor = useCallback((doctor: PublicDoctor) => setModalDoctor(doctor), []);
  const closeDoctor = useCallback(() => setModalDoctor(null), []);

  useEffect(() => {
    if (!quickDate) {
      const today = toHospitalWallTime(new Date()).slice(0, 10);
      if (today) setQuickDate(today);
    }
  }, [quickDate]);

  const value = useMemo<DirectoryContextValue>(
    () => ({
      departments,
      doctors,
      loading,
      error,
      departmentFilter,
      setDepartmentFilter,
      requestDepartmentFilter,
      quickDepartment,
      setQuickDepartment,
      quickDoctor,
      setQuickDoctor,
      quickDate,
      setQuickDate,
      modalDoctor,
      openDoctor,
      closeDoctor,
    }),
    [departments, doctors, loading, error, departmentFilter, requestDepartmentFilter, quickDepartment, quickDoctor, quickDate, modalDoctor, openDoctor, closeDoctor],
  );

  return <DirectoryContext.Provider value={value}>{children}</DirectoryContext.Provider>;
}

export function useDirectory() {
  const context = useContext(DirectoryContext);
  if (!context) throw new Error('useDirectory must be used within DirectoryProvider');
  return context;
}
