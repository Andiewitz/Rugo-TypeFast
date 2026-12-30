mock_provider "oci" {
  mock_data "oci_core_subnet" {
    defaults = {
      vcn_id                     = "vcn"
      prohibit_public_ip_on_vnic = true
      cidr_block                 = "10.10.0.0/20"
    }
  }
}

variables {
  compartment_id       = "compartment"
  region               = "us-ashburn-1"
  vcn_id               = "vcn"
  kubernetes_version   = "v1.34.2"
  subnets              = { endpoint = "private-api", workers = "private-workers", pods = "private-pods", edge = "edge" }
  availability_domains = ["domain-1", "domain-2"]
  node_image_id        = "image"
}

run "small_private_cluster" {
  command = apply
  assert {
    condition     = oci_containerengine_cluster.rugo.endpoint_config[0].is_public_ip_enabled == false && output.trusted_pod_cidr == "10.10.0.0/20"
    error_message = "Private control plane and trusted pod CIDR required."
  }
  assert {
    condition     = oci_containerengine_node_pool.api.node_config_details[0].size == 1 && length(oci_containerengine_node_pool.api.node_config_details[0].placement_configs) == 2
    error_message = "Start small while honoring operator placement choices."
  }
}

run "separate_edge" {
  command = plan
  variables {
    subnets = { endpoint = "endpoint", workers = "shared", pods = "pod", edge = "shared" }
  }
  expect_failures = [var.subnets]
}

run "private_pods" {
  command = plan
  override_data {
    target = data.oci_core_subnet.network["pods"]
    values = { prohibit_public_ip_on_vnic = false, cidr_block = "10.10.0.0/20", vcn_id = "vcn" }
  }
  expect_failures = [oci_containerengine_cluster.rugo]
}

run "unrelated_vcn" {
  command = plan
  override_data {
    target = data.oci_core_subnet.network["edge"]
    values = { vcn_id = "other", cidr_block = "10.12.1.0/24" }
  }
  expect_failures = [oci_containerengine_cluster.rugo]
}

run "service_cidr_inside_subnet" {
  command = plan
  variables { service_cidr = "10.10.1.0/24" }
  expect_failures = [oci_containerengine_cluster.rugo]
}

run "subnet_inside_service_cidr" {
  command = plan
  variables { service_cidr = "10.10.0.0/16" }
  expect_failures = [oci_containerengine_cluster.rugo]
}
