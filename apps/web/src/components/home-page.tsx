'use client';

import { useEffect, useState } from 'react';

import { apiRequest } from '@/lib/api';

import { DirectoryProvider, type PublicDepartment, type PublicDoctor } from './home/directory-context';
import { DoctorModal } from './home/doctor-modal';
import { SiteFooter } from './home/site-footer';
import { DepartmentsSection } from './home/departments-section';
import { FeaturedDoctors } from './home/featured-doctors';
import { FinalCta } from './home/final-cta';
import { Hero } from './home/hero';
import { HowItWorks } from './home/how-it-works';
import { PatientPortal } from './home/patient-portal';
import { QuickSearch } from './home/quick-search';
import { SiteHeader } from './home/site-header';
import { WhyCareFlow } from './home/why-careflow';

export default function HomePage() {
  const [departments, setDepartments] = useState<PublicDepartment[]>([]);
  const [doctors, setDoctors] = useState<PublicDoctor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [departmentResult, doctorResult] = await Promise.all([
          apiRequest<{ items: PublicDepartment[] }>('/departments?limit=100'),
          apiRequest<{ items: PublicDoctor[] }>('/doctors?limit=100'),
        ]);
        if (cancelled) return;
        setDepartments(departmentResult.items);
        setDoctors(doctorResult.items);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load hospital directories.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <DirectoryProvider departments={departments} doctors={doctors} loading={loading} error={error}>
      <a className="hf-skip-link" href="#main">Skip to content</a>
      <SiteHeader />
      <main id="main">
        <Hero />
        <QuickSearch />
        <DepartmentsSection />
        <HowItWorks />
        <FeaturedDoctors />
        <PatientPortal />
        <WhyCareFlow />
        <FinalCta />
      </main>
      <SiteFooter />
      <DoctorModal />
    </DirectoryProvider>
  );
}
