terraform {
  required_version = ">= 1.9, < 2.0"
  required_providers {
    oci = {
      source  = "oracle/oci"
      version = "7.22.0"
    }
  }
}

# Credentials stay in the OCI provider's environment or local profile.
provider "oci" {
  region = var.region
}

data "oci_core_subnet" "network" {
  for_each  = tomap(var.subnets)
  subnet_id = each.value
}

resource "oci_containerengine_cluster" "rugo" {
  name               = var.name
  compartment_id     = var.compartment_id
  vcn_id             = var.vcn_id
  kubernetes_version = var.kubernetes_version
  type               = "BASIC_CLUSTER"

  cluster_pod_network_options {
    cni_type = "OCI_VCN_IP_NATIVE"
  }
  endpoint_config {
    is_public_ip_enabled = false
    subnet_id            = var.subnets.endpoint
  }
  options {
    service_lb_subnet_ids = [var.subnets.edge]
    kubernetes_network_config {
      services_cidr = var.service_cidr
    }
  }

  lifecycle {
    precondition {
      condition     = alltrue([for s in data.oci_core_subnet.network : s.vcn_id == var.vcn_id])
      error_message = "All OKE subnets must belong to the chosen VCN."
    }
    precondition {
      condition     = alltrue([for k in ["endpoint", "workers", "pods"] : data.oci_core_subnet.network[k].prohibit_public_ip_on_vnic])
      error_message = "Endpoint, worker and pod subnets must be private."
    }
    precondition {
      condition = alltrue([for s in data.oci_core_subnet.network :
        cidrhost(s.cidr_block, 0) != cidrhost(format("%s/%s", cidrhost(var.service_cidr, 0), split("/", s.cidr_block)[1]), 0) &&
        cidrhost(var.service_cidr, 0) != cidrhost(format("%s/%s", cidrhost(s.cidr_block, 0), split("/", var.service_cidr)[1]), 0)
      ])
      error_message = "Service addresses must not overlap OKE subnets."
    }
  }
}

resource "oci_containerengine_node_pool" "api" {
  compartment_id     = var.compartment_id
  cluster_id         = oci_containerengine_cluster.rugo.id
  kubernetes_version = var.kubernetes_version
  name               = "${var.name}-workers"
  # Use AMD64 workers for the current release image.
  node_shape = "VM.Standard.E4.Flex"
  node_shape_config {
    ocpus         = var.workers.ocpus
    memory_in_gbs = var.workers.memory_gib
  }
  node_source_details {
    source_type = "IMAGE"
    image_id    = var.node_image_id
  }
  node_config_details {
    size = var.workers.count
    dynamic "placement_configs" {
      for_each = var.availability_domains
      content {
        availability_domain = placement_configs.value
        subnet_id           = var.subnets.workers
      }
    }
    node_pool_pod_network_option_details {
      cni_type          = "OCI_VCN_IP_NATIVE"
      pod_subnet_ids    = [var.subnets.pods]
      max_pods_per_node = 31
    }
  }
}

output "cluster_id" {
  value = oci_containerengine_cluster.rugo.id
}

output "trusted_pod_cidr" {
  description = "Use for the chart proxyCIDR only after enforcing its network policies."
  value       = data.oci_core_subnet.network["pods"].cidr_block
}

output "edge_subnet_id" {
  value = var.subnets.edge
}
