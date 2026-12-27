'use client';

import { Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import { useDirectory } from './directory-context';

export function QuickSearch() {
  const router = useRouter();
  const {
    departments,
    doctors,
    loading,
    quickDepartment,
    setQuickDepartment,
    quickDoctor,
    setQuickDoctor,
    quickDate,
    setQuickDate,
  } = useDirectory();

  useEffect(() => {
    if (!quickDate) {
      const today = new Date().toISOString().slice(0, 10);
      setQuickDate(today);
    }
  }, [quickDate, setQuickDate]);

  const availableDoctors =
    quickDepartment === 'all'
      ? doctors
      : doctors.filter((doctor) => doctor.departmentIds.some((department) => department._id === quickDepartment));

  function handleDepartmentChange(value: string) {
    setQuickDepartment(value);
    if (value === 'all') setQuickDoctor('all');
    else {
      const doctor = doctors.find((item) => item._id === quickDoctor);
      if (doctor && !doctor.departmentIds.some((department) => department._id === value)) {
        setQuickDoctor('all');
      }
    }
  }

  function handleDoctorChange(value: string) {
    setQuickDoctor(value);
    if (value !== 'all') {
      const doctor = doctors.find((item) => item._id === value);
      if (doctor && doctor.departmentIds.length > 0) {
        setQuickDepartment(doctor.departmentIds[0]._id);
      }
    }
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const params = new URLSearchParams();
    if (quickDepartment !== 'all') params.set('department', quickDepartment);
    if (quickDoctor !== 'all') params.set('doctor', quickDoctor);
    if (quickDate) params.set('date', quickDate);
    const query = params.toString();
    router.push(`/patient/book-appointment${query ? `?${query}` : ''}`);
  }

  const today = new Date().toISOString().slice(0, 10);

  return (
    <section className="hf-search-section" aria-label="Quick appointment search">
      <div className="hf-container">
        <form className="hf-search-card" onSubmit={handleSubmit}>
          <div className="hf-search-head">
            <h2>Find the Care You Need</h2>
            <p>Check available specialists and consultation dates</p>
          </div>
          <div className="hf-search-grid">
            <label className="hf-field">
              <span>Select Department</span>
              <select value={quickDepartment} onChange={(event) => handleDepartmentChange(event.target.value)} disabled={loading}>
                <option value="all">{loading ? 'Loading departments…' : 'All Departments'}</option>
                {departments.map((department) => (
                  <option key={department._id} value={department._id}>{department.name}</option>
                ))}
              </select>
            </label>
            <label className="hf-field">
              <span>Select Doctor</span>
              <select value={quickDoctor} onChange={(event) => handleDoctorChange(event.target.value)} disabled={loading}>
                <option value="all">{loading ? 'Loading doctors…' : 'Any Available Doctor'}</option>
                {availableDoctors.map((doctor) => (
                  <option key={doctor._id} value={doctor._id}>
                    {doctor.user?.fullName ?? doctor.doctorCode}
                    {doctor.specialty ? ` (${doctor.specialty})` : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="hf-field">
              <span>Select Appointment Date</span>
              <input
                type="date"
                value={quickDate}
                min={today}
                onChange={(event) => setQuickDate(event.target.value)}
              />
            </label>
            <button type="submit" className="hf-btn hf-btn-primary">
              <Search size={18} aria-hidden="true" />
              Search Availability
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
