'use client';

import { Activity, Baby, Brain, Ear, Eye, HeartPulse, Sparkles, Stethoscope } from 'lucide-react';

import { useDirectory } from './directory-context';

function departmentIcon(slug: string) {
  const value = (slug || '').toLowerCase();
  if (value.includes('cardio')) return <HeartPulse size={20} aria-hidden="true" />;
  if (value.includes('derma')) return <Sparkles size={20} aria-hidden="true" />;
  if (value.includes('pediatric') || value.includes('paed')) return <Baby size={20} aria-hidden="true" />;
  if (value.includes('neuro')) return <Brain size={20} aria-hidden="true" />;
  if (value.includes('ophth')) return <Eye size={20} aria-hidden="true" />;
  if (value.includes('ent') || value.includes('ear')) return <Ear size={20} aria-hidden="true" />;
  if (value.includes('ortho')) return <Activity size={20} aria-hidden="true" />;
  return <Stethoscope size={20} aria-hidden="true" />;
}

export function DepartmentsSection() {
  const { departments, loading, error, requestDepartmentFilter } = useDirectory();

  return (
    <section className="hf-section" id="departments">
      <div className="hf-container">
        <div className="hf-section-head">
          <div>
            <h2>Care Across Every Specialty</h2>
            <p>Explore medical specialties and find the right care for your needs.</p>
          </div>
        </div>
        {error && <div className="hf-error">{error}</div>}
        {loading && (
          <div className="hf-dept-grid">
            {Array.from({ length: 3 }).map((_, index) => (
              <div key={index} className="hf-dept-card">
                <div className="hf-skeleton hf-skeleton-card" />
              </div>
            ))}
          </div>
        )}
        {!loading && !error && departments.length === 0 && (
          <div className="hf-empty">
            <strong>No departments available yet</strong>
            Departments will appear here once they are configured by the hospital.
          </div>
        )}
        {!loading && departments.length > 0 && (
          <div className="hf-dept-grid">
            {departments.map((department) => (
              <article key={department._id} className="hf-dept-card">
                <div className="hf-dept-top">
                  <span className="hf-dept-icon">{departmentIcon(department.slug)}</span>
                  <div>
                    <h3>{department.name}</h3>
                    <p>{department.description || 'Explore doctors and consultation availability in this department.'}</p>
                  </div>
                </div>
                <button type="button" className="hf-dept-link" onClick={() => requestDepartmentFilter(department._id)}>
                  Explore Doctors
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                    <path d="M5 12h14M13 6l6 6-6 6" />
                  </svg>
                </button>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
